-- Proctored Q banks turn each rule on or off. Existing Q banks keep every rule, as before.
ALTER TABLE qbanks ADD COLUMN proctor_rules text[] NOT NULL
 DEFAULT ARRAY['tab_hidden','focus_lost','fullscreen_exit','split_screen','second_screen','second_tab','left_page','block_copy','watermark']::text[]
 CHECK (proctor_rules <@ ARRAY['tab_hidden','focus_lost','fullscreen_exit','split_screen','second_screen','second_tab','left_page','block_copy','watermark']::text[]);

-- Learner details from a staff list. Only the name and phone are required. Employee IDs are unique when present.
ALTER TABLE accounts
 ADD COLUMN employee_id text CHECK (employee_id IS NULL OR length(employee_id) BETWEEN 1 AND 50),
 ADD COLUMN designation text NOT NULL DEFAULT '' CHECK (length(designation) <= 100),
 ADD COLUMN email text NOT NULL DEFAULT '' CHECK (length(email) <= 200);
CREATE UNIQUE INDEX accounts_employee_id ON accounts (lower(employee_id)) WHERE employee_id IS NOT NULL;
