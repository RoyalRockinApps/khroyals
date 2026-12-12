# The test environment. Account ids come from foundation's outputs (they aren't secrets).
environment         = "test"
account_id          = "000000000000" # foundation output accounts.test
backup_account_id   = "000000000000" # foundation output accounts.backup
web_origin          = "https://royalrockinapps.github.io"
deletion_protection = false
alert_emails        = []

# Every school in schools/index.js (tests/aws-terraform.test.ts checks).
schools = [
  { id = "khroyals", name = "KH Royals" },
  { id = "wca", name = "WCA" },
]
