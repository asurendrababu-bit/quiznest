CREATE TABLE accounts (
 id uuid PRIMARY KEY, name text NOT NULL, phone text NOT NULL UNIQUE,
 password_hash text NOT NULL, role text NOT NULL CHECK(role IN ('admin','student')),
 must_change_password boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
 token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES accounts(id),
 csrf_token text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE subjects (
 id uuid PRIMARY KEY, name text NOT NULL UNIQUE, description text NOT NULL DEFAULT '',
 available boolean NOT NULL DEFAULT false, duration_minutes integer NOT NULL DEFAULT 45 CHECK(duration_minutes BETWEEN 1 AND 240),
 question_count integer NOT NULL DEFAULT 25 CHECK(question_count BETWEEN 1 AND 500),
 topic_counts jsonb NOT NULL DEFAULT '{}', revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE questions (
 id uuid PRIMARY KEY, subject_id uuid NOT NULL REFERENCES subjects(id), source_id text NOT NULL,
 topic text NOT NULL, text text NOT NULL, options jsonb NOT NULL, correct_option text NOT NULL CHECK(correct_option IN ('A','B','C','D')),
 explanation text NOT NULL, UNIQUE(subject_id, source_id)
);
CREATE INDEX questions_subject ON questions(subject_id);
CREATE TABLE attempt_allowances (
 user_id uuid NOT NULL REFERENCES accounts(id), subject_id uuid NOT NULL REFERENCES subjects(id),
 additional integer NOT NULL DEFAULT 0 CHECK(additional>=0), PRIMARY KEY(user_id,subject_id)
);
CREATE TABLE attempts (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES accounts(id), subject_id uuid NOT NULL REFERENCES subjects(id),
 subject_name text NOT NULL, status text NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','submitted','expired')),
 questions jsonb NOT NULL, answers jsonb NOT NULL DEFAULT '{}', review_flags jsonb NOT NULL DEFAULT '[]',
 config jsonb NOT NULL, started_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 submitted_at timestamptz, finalized_at timestamptz, result jsonb,
 CHECK(expires_at>started_at)
);
CREATE UNIQUE INDEX one_active_attempt ON attempts(user_id,subject_id) WHERE status='in_progress';
CREATE INDEX attempts_expiry ON attempts(expires_at) WHERE status='in_progress';
CREATE INDEX attempts_user ON attempts(user_id);
CREATE TABLE import_previews (
 id uuid PRIMARY KEY, subject_id uuid NOT NULL REFERENCES subjects(id), user_id uuid NOT NULL REFERENCES accounts(id),
 subject_revision integer NOT NULL, questions jsonb NOT NULL, expires_at timestamptz NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON accounts,sessions,subjects,questions,attempt_allowances,attempts,import_previews TO "${appUser}";
