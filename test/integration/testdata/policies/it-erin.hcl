# erin uses a Vault that Kubelook's configuration knows nothing about: another path and another role.
path "teams/alpha/config"       { capabilities = ["read"] }
path "teams/alpha/roles"        { capabilities = ["list"] }
path "teams/alpha/creds/oncall" { capabilities = ["update"] }
