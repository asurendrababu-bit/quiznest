-- Phone numbers no longer require a country code. Sign-in matches on digits only, so
-- "+91 77995 97377", "917799597377" and "91-7799-597377" are the same account; this index
-- keeps one account per digit sequence and makes that lookup fast.
CREATE UNIQUE INDEX accounts_phone_digits ON accounts ((regexp_replace(phone, '[^0-9]', '', 'g')));

-- Q banks: named assessments built from hand-picked questions across subjects and assigned
-- to specific learners. Questions are referenced (not copied) so edits made in a subject apply;
-- deleting or re-importing a question removes it from its Q banks. Attempts still snapshot.
CREATE TABLE qbanks (
 id uuid PRIMARY KEY, name text NOT NULL UNIQUE, description text NOT NULL DEFAULT '',
 duration_minutes integer NOT NULL CHECK(duration_minutes BETWEEN 1 AND 240),
 question_count integer CHECK(question_count BETWEEN 1 AND 500), -- NULL: every selected question
 available boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE qbank_questions (
 qbank_id uuid NOT NULL REFERENCES qbanks(id) ON DELETE CASCADE,
 question_id uuid NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
 PRIMARY KEY(qbank_id, question_id)
);
CREATE INDEX qbank_questions_question ON qbank_questions(question_id);
CREATE TABLE qbank_assignments (
 qbank_id uuid NOT NULL REFERENCES qbanks(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES accounts(id),
 additional integer NOT NULL DEFAULT 0 CHECK(additional>=0), -- retakes granted beyond the first attempt
 assigned_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(qbank_id, user_id)
);
CREATE INDEX qbank_assignments_user ON qbank_assignments(user_id);

-- An attempt now comes from either a subject or a Q bank.
ALTER TABLE attempts ALTER COLUMN subject_id DROP NOT NULL;
ALTER TABLE attempts ADD COLUMN qbank_id uuid REFERENCES qbanks(id);
ALTER TABLE attempts ADD CONSTRAINT attempts_one_source CHECK ((subject_id IS NULL) <> (qbank_id IS NULL));
CREATE UNIQUE INDEX one_active_qbank_attempt ON attempts(user_id, qbank_id) WHERE status='in_progress' AND qbank_id IS NOT NULL;
CREATE INDEX attempts_qbank ON attempts(qbank_id) WHERE qbank_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON qbanks, qbank_questions, qbank_assignments TO "${appUser}";
