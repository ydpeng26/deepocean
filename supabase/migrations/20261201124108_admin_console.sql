-- Admin APIs deliberately return a limited projection, never auth records or private logs.
CREATE TABLE supdiver_private.post_moderation (
  post_id uuid PRIMARY KEY REFERENCES public.forum_posts(id) ON DELETE CASCADE,
  hidden boolean NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE supdiver_private.moderation_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id uuid NOT NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  hidden boolean NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE supdiver_private.post_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE supdiver_private.moderation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON supdiver_private.post_moderation, supdiver_private.moderation_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON supdiver_private.post_moderation, supdiver_private.moderation_events TO service_role;

CREATE FUNCTION supdiver_private.post_is_hidden(target uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS(SELECT 1 FROM supdiver_private.post_moderation WHERE post_id=target AND hidden);
$$;
REVOKE ALL ON FUNCTION supdiver_private.post_is_hidden(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION supdiver_private.post_is_hidden(uuid) TO authenticated;
-- Restrictive policy also applies to parent visibility checks for comments/likes/bookmarks/media.
CREATE POLICY "moderation read boundary" ON public.forum_posts AS RESTRICTIVE
 FOR SELECT TO authenticated USING (NOT (SELECT supdiver_private.post_is_hidden(id)));

CREATE FUNCTION supdiver_private.admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NOT supdiver_private.is_feedback_admin() THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'users', (SELECT count(*) FROM auth.users WHERE NOT coalesce(is_anonymous,false) AND deleted_at IS NULL),
  'new_users', (SELECT count(*) FROM auth.users WHERE NOT coalesce(is_anonymous,false) AND deleted_at IS NULL AND created_at >= now()-interval '7 days'),
  'logs', (SELECT count(*) FROM public.dives),
  'dives', (SELECT coalesce(sum(dive_count),0) FROM public.dives),
  'public_posts', (SELECT count(*) FROM public.forum_posts WHERE visibility='public'),
  'hidden_posts', (SELECT count(*) FROM public.forum_posts p JOIN supdiver_private.post_moderation m ON m.post_id=p.id WHERE p.visibility='public' AND m.hidden),
  'unread_feedback', (SELECT count(*) FROM public.website_feedback WHERE status='unread')+(SELECT count(*) FROM public.guest_contact_messages WHERE status='unread'),
  'generated_at', now());
END; $$;

CREATE FUNCTION supdiver_private.admin_users(p_search text DEFAULT '', p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; needle text := left(trim(coalesce(p_search,'')),120);
BEGIN
 IF NOT supdiver_private.is_feedback_admin() THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 THEN RAISE EXCEPTION 'Invalid page'; END IF;
 WITH matched AS MATERIALIZED (
  SELECT u.id,u.email,u.created_at,u.email_confirmed_at IS NOT NULL AS confirmed,p.display_name
  FROM auth.users u LEFT JOIN public.profiles p ON p.id=u.id
  WHERE NOT coalesce(u.is_anonymous,false) AND u.deleted_at IS NULL
   AND (needle='' OR strpos(lower(coalesce(u.email,'')),lower(needle))>0
    OR strpos(lower(coalesce(p.display_name,'')),lower(needle))>0 OR u.id::text=needle)
 ), page AS (SELECT * FROM matched ORDER BY created_at DESC,id LIMIT 20 OFFSET p_page*20)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'rows',coalesce((
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id) FROM (
   SELECT page.*, (SELECT count(*) FROM public.dives d WHERE d.user_id=page.id) AS logs,
    (SELECT coalesce(sum(d.dive_count),0) FROM public.dives d WHERE d.user_id=page.id) AS dives,
    (SELECT count(*) FROM public.forum_posts f WHERE f.user_id=page.id AND f.visibility='public') AS posts
   FROM page) x),'[]'::jsonb)) INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION supdiver_private.admin_posts(p_search text DEFAULT '', p_page integer DEFAULT 0, p_filter text DEFAULT 'all') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb; needle text := left(trim(coalesce(p_search,'')),120);
BEGIN
 IF NOT supdiver_private.is_feedback_admin() THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 OR p_filter IS NULL OR p_filter NOT IN ('all','visible','hidden') THEN RAISE EXCEPTION 'Invalid filter'; END IF;
 WITH matched AS MATERIALIZED (
  SELECT p.id,p.title,p.body,p.author_name,p.created_at,coalesce(m.hidden,false) AS hidden,m.reason,m.updated_at AS moderated_at
  FROM public.forum_posts p LEFT JOIN supdiver_private.post_moderation m ON m.post_id=p.id
  WHERE p.visibility='public'
   AND (p_filter='all' OR coalesce(m.hidden,false)=(p_filter='hidden'))
   AND (needle='' OR strpos(lower(p.title),lower(needle))>0 OR strpos(lower(p.body),lower(needle))>0)
 ), page AS (SELECT * FROM matched ORDER BY created_at DESC,id LIMIT 20 OFFSET p_page*20)
 SELECT jsonb_build_object('total',(SELECT count(*) FROM matched),'rows',coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at DESC,id) FROM page),'[]'::jsonb)) INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION supdiver_private.admin_moderate_post(p_id uuid,p_expected boolean,p_hidden boolean,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_hidden boolean;
BEGIN
 IF NOT supdiver_private.is_feedback_admin() THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 IF p_hidden IS NULL OR p_expected IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Reason required'; END IF;
 PERFORM 1 FROM public.forum_posts WHERE id=p_id AND visibility='public' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Post unavailable' USING ERRCODE='40001'; END IF;
 SELECT coalesce((SELECT hidden FROM supdiver_private.post_moderation WHERE post_id=p_id),false) INTO current_hidden;
 IF current_hidden IS DISTINCT FROM p_expected OR p_hidden=current_hidden THEN RAISE EXCEPTION 'Post changed; refresh first' USING ERRCODE='40001'; END IF;
 INSERT INTO supdiver_private.post_moderation(post_id,hidden,reason,updated_by) VALUES(p_id,p_hidden,trim(p_reason),auth.uid())
 ON CONFLICT(post_id) DO UPDATE SET hidden=excluded.hidden,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=now();
 INSERT INTO supdiver_private.moderation_events(post_id,actor_id,hidden,reason) VALUES(p_id,auth.uid(),p_hidden,trim(p_reason));
END; $$;

CREATE FUNCTION supdiver_private.admin_events(p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT supdiver_private.is_feedback_admin() THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 IF p_page IS NULL OR p_page<0 OR p_page>100000 THEN RAISE EXCEPTION 'Invalid page'; END IF;
 SELECT jsonb_build_object('total',(SELECT count(*) FROM supdiver_private.moderation_events),'rows',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC,x.id DESC) FROM (SELECT * FROM supdiver_private.moderation_events ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET p_page*20) x),'[]'::jsonb)) INTO result;
 RETURN result;
END; $$;

CREATE FUNCTION public.admin_overview() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT supdiver_private.admin_overview(); $$;
CREATE FUNCTION public.admin_users(p_search text DEFAULT '',p_page integer DEFAULT 0) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT supdiver_private.admin_users(p_search,p_page); $$;
CREATE FUNCTION public.admin_posts(p_search text DEFAULT '',p_page integer DEFAULT 0,p_filter text DEFAULT 'all') RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT supdiver_private.admin_posts(p_search,p_page,p_filter); $$;
CREATE FUNCTION public.admin_moderate_post(p_id uuid,p_expected boolean,p_hidden boolean,p_reason text) RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT supdiver_private.admin_moderate_post(p_id,p_expected,p_hidden,p_reason); $$;
CREATE FUNCTION public.admin_events(p_page integer DEFAULT 0) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT supdiver_private.admin_events(p_page); $$;
REVOKE ALL ON FUNCTION supdiver_private.admin_overview(),supdiver_private.admin_users(text,integer),supdiver_private.admin_posts(text,integer,text),supdiver_private.admin_moderate_post(uuid,boolean,boolean,text),supdiver_private.admin_events(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION supdiver_private.admin_overview(),supdiver_private.admin_users(text,integer),supdiver_private.admin_posts(text,integer,text),supdiver_private.admin_moderate_post(uuid,boolean,boolean,text),supdiver_private.admin_events(integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_overview(),public.admin_users(text,integer),public.admin_posts(text,integer,text),public.admin_moderate_post(uuid,boolean,boolean,text),public.admin_events(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_overview(),public.admin_users(text,integer),public.admin_posts(text,integer,text),public.admin_moderate_post(uuid,boolean,boolean,text),public.admin_events(integer) TO authenticated;
NOTIFY pgrst,'reload schema';
