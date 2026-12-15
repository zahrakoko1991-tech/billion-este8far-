-- Anonymous device rows predate accounts and may carry privacy_mode=1 because
-- that used to be the schema default, not a deliberate ranking opt-in. Keep all
-- rows and ownership keys intact, but exclude unlinked identities from public
-- rankings. Account-linked profiles retain their explicitly stored setting.
UPDATE users
   SET privacy_mode = 0
 WHERE privacy_mode <> 0
   AND id NOT IN (SELECT user_id FROM accounts);
