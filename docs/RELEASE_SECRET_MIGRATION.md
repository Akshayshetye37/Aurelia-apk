# Release signing secret migration

The release-signing workflow must only receive the signing identity from the
\`aurelia-qualification\` environment. Repository-level secrets are available to
workflows from editable branches and must not remain configured.

## One-time administrator token

The migration workflow uses a short-lived fine-grained personal access token
from the repository owner's existing GitHub account. A second GitHub account
is not required.

Create a fine-grained token scoped only to \`Akshayshetye37/Aurelia-apk\` with:

- Repository **Secrets**: read and write.
- Repository **Environments**: read and write.
- A short expiration (preferably one day).

Do not grant Contents, Administration, Actions, or organization-wide access.

Add the token as the environment secret \`AURELIA_SECRETS_ADMIN_TOKEN\` under
Settings → Environments → \`aurelia-qualification\` → Environment secrets.
Do not add it as a repository secret. The environment is restricted to \`main\`.

## Run the migration

1. First merge the existing trusted workflow change into \`main\` through the
   approved PR chain. The migration workflow in a feature branch is not trusted
   and must not be dispatched.
2. Confirm the \`aurelia-qualification\` environment is still restricted to
   \`main\`.
3. Open Actions → **Move Aurelia release credentials into protected
   environment**.
4. Run it from \`main\` with \`confirm_migration=true\`.
5. Confirm the workflow verifies all four environment secrets before deleting
   the repository copies. It also deletes the one-time administrator token
   from the environment after success.
6. Revoke the fine-grained token from GitHub Developer Settings after the run.

The four signing secrets moved by this workflow are:

- \`AURELIA_RELEASE_KEYSTORE_BASE64\`
- \`AURELIA_RELEASE_KEYSTORE_PASSWORD\`
- \`AURELIA_RELEASE_KEY_ALIAS\`
- \`AURELIA_RELEASE_KEY_PASSWORD\`

If the workflow fails during the copy or verification phase, it stops before
deleting repository copies. Do not run a signing workflow until the migration
is verified and a fresh security review confirms the trust boundary.
