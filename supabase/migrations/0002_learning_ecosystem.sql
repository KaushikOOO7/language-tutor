BEGIN;

CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS conversation_id uuid;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS position integer;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS metadata jsonb;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS updated_at timestamptz;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS tutor_sections jsonb;
ALTER TABLE public.messages
  ADD CONSTRAINT guide_message_owner_fk FOREIGN KEY (conversation_id, user_id)
  REFERENCES public.conversations(id, user_id) ON DELETE CASCADE,
  ADD CONSTRAINT guide_message_position_check CHECK (conversation_id IS NULL OR (position IS NOT NULL AND position >= 0));
ALTER TABLE public.tool_history ADD COLUMN IF NOT EXISTS favourite boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  activity_id uuid NOT NULL REFERENCES public.activities(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (user_id, activity_id)
);
CREATE INDEX IF NOT EXISTS guide_history ON public.conversations(user_id, updated_at DESC, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS guide_message_order ON public.messages(conversation_id, position) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_history ON public.notifications(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS user_tool_history ON public.tool_history(user_id, tool, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS user_activities_history ON public.activities(user_id, language, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS user_steps_history ON public.run_steps(run_id, started_at);

-- The application authenticates its existing opaque cookie on the server.
-- It then switches to this non-login role with a transaction-local owner ID.
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'language_tutor_app') THEN
    CREATE ROLE language_tutor_app NOLOGIN NOBYPASSRLS;
  END IF;
END
$role$;
GRANT language_tutor_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO language_tutor_app;

DO $rls$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'profiles','language_profiles','user_preferences','agent_runs','tool_history',
    'communication_sessions','communication_turns','activities','attempts','messages',
    'vocabulary','reviews','learning_plans','learner_insights','agent_memories','conversations','notifications'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', relation);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO language_tutor_app', relation);
    EXECUTE format(
      'CREATE POLICY learner_owner ON public.%I FOR ALL TO language_tutor_app
       USING (user_id = nullif(current_setting(''app.learner_id'', true), '''')::uuid)
       WITH CHECK (user_id = nullif(current_setting(''app.learner_id'', true), '''')::uuid)', relation);
  END LOOP;
END
$rls$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.run_steps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.users, public.sessions, public.run_steps FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.run_steps TO language_tutor_app;
CREATE POLICY learner_run_steps ON public.run_steps FOR ALL TO language_tutor_app
  USING (EXISTS (SELECT 1 FROM public.agent_runs r WHERE r.id = run_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.agent_runs r WHERE r.id = run_id));

COMMIT;
