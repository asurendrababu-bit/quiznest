-- Q banks now own every assessment setting; subjects only hold questions.
ALTER TABLE qbanks ADD COLUMN topic_counts jsonb NOT NULL DEFAULT '{}';
ALTER TABLE qbanks ADD COLUMN everyone boolean NOT NULL DEFAULT false;

-- Retakes are stored apart from assignments, so Q banks open to every learner can grant them too.
CREATE TABLE qbank_retakes (
 qbank_id uuid NOT NULL REFERENCES qbanks(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES accounts(id),
 additional integer NOT NULL CHECK(additional>0), PRIMARY KEY(qbank_id,user_id)
);
INSERT INTO qbank_retakes(qbank_id,user_id,additional) SELECT qbank_id,user_id,additional FROM qbank_assignments WHERE additional>0;
ALTER TABLE qbank_assignments DROP COLUMN additional;

-- Each subject that learners could take, or that has saved quotas, history or retakes, becomes an equivalent
-- Q bank: the same time limit, length and topic quotas over all of the subject's questions, open to every learner
-- if the subject was available. The Q bank reuses the subject's id, which links the statements below.
INSERT INTO qbanks(id,name,description,duration_minutes,question_count,available,everyone,topic_counts,created_at)
SELECT s.id,
 CASE WHEN EXISTS(SELECT 1 FROM qbanks b WHERE lower(b.name)=lower(s.name)) THEN left(s.name,85)||' (subject test)' ELSE s.name END,
 s.description, s.duration_minutes,
 CASE WHEN s.topic_counts<>'{}'::jsonb THEN s.question_count ELSE NULLIF(LEAST(s.question_count,(SELECT count(*)::integer FROM questions q WHERE q.subject_id=s.id)),0) END,
 s.available AND EXISTS(SELECT 1 FROM questions q WHERE q.subject_id=s.id),
 s.available,
 COALESCE((SELECT jsonb_object_agg(s.id::text||':'||t.key,t.value) FROM jsonb_each(s.topic_counts) t WHERE (t.value)::integer>0),'{}'::jsonb),
 s.created_at
FROM subjects s
WHERE s.available OR s.topic_counts<>'{}'::jsonb
 OR EXISTS(SELECT 1 FROM attempts a WHERE a.subject_id=s.id)
 OR EXISTS(SELECT 1 FROM attempt_allowances r WHERE r.subject_id=s.id AND r.additional>0);
INSERT INTO qbank_questions(qbank_id,question_id) SELECT b.id,q.id FROM qbanks b JOIN questions q ON q.subject_id=b.id;
INSERT INTO qbank_assignments(qbank_id,user_id)
 SELECT a.subject_id,a.user_id FROM attempts a JOIN qbanks b ON b.id=a.subject_id
 UNION SELECT r.subject_id,r.user_id FROM attempt_allowances r JOIN qbanks b ON b.id=r.subject_id WHERE r.additional>0
 ON CONFLICT DO NOTHING;
INSERT INTO qbank_retakes(qbank_id,user_id,additional)
 SELECT r.subject_id,r.user_id,r.additional FROM attempt_allowances r JOIN qbanks b ON b.id=r.subject_id WHERE r.additional>0;

-- Past and in-progress subject attempts now belong to their Q bank, so they count toward its attempt limit.
UPDATE attempts SET qbank_id=subject_id,subject_id=NULL WHERE subject_id IS NOT NULL;
DROP INDEX one_active_attempt;
ALTER TABLE attempts DROP CONSTRAINT attempts_one_source;
ALTER TABLE attempts DROP COLUMN subject_id;
ALTER TABLE attempts ALTER COLUMN qbank_id SET NOT NULL;

DROP TABLE attempt_allowances;
ALTER TABLE subjects DROP COLUMN available, DROP COLUMN duration_minutes, DROP COLUMN question_count, DROP COLUMN topic_counts;
GRANT SELECT, INSERT, UPDATE, DELETE ON qbank_retakes TO "${appUser}";
