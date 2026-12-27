-- Run after the corrected migration 19. Keep RLS enabled.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.ns_share_external_video(jsonb)') IS NULL OR to_regprocedure('public.ns_video_member()') IS NULL OR to_regprocedure('public.ns_hosted_reserve(text,text,text,text[],integer)') IS NULL OR to_regprocedure('public.ns_hosted_action(uuid,text)') IS NULL THEN
  RAISE EXCEPTION 'Run corrected migration 19 first';
 END IF;
END $$;
-- Keep the old direct administrative maintenance policies, but remove fixed UID dependence.
ALTER POLICY "Admin can insert videos" ON public.videos WITH CHECK (public.novashare_is_admin());
ALTER POLICY "Admin can update videos" ON public.videos USING (public.novashare_is_admin()) WITH CHECK (public.novashare_is_admin());
ALTER POLICY "Admin can delete videos" ON public.videos USING (public.novashare_is_admin());
COMMIT;
