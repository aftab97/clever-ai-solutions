-- One end date per demo: copy each business's demo_expires_at onto its assigned demo number(s).
-- Before this, the two were set separately and drifted apart by hours. From now on updateBusiness keeps them in step.
-- Only dates change; no rows are deleted and no number changes hands.
update phone_numbers p
set expires_at = b.demo_expires_at
from businesses b
where p.business_id = b.id
  and p.purpose = 'demo'
  and p.expires_at is distinct from b.demo_expires_at;
