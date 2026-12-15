# Release signing secret migration

The production signing identity must be available only to jobs that reference
the protected `aurelia-qualification` environment. Repository-scoped signing
secrets are accessible to workflows on editable branches and must not remain
configured after migration.

## One-time administrator token

The reviewed migration workflow runs only from protected `main`, does not
check out repository code, requires an explicit dispatch confirmation, and
verifies that `aurelia-qualification` has required reviewers and allows exactly
the `main` branch before it touches credentials.

Create a short-lived fine-grained personal access token from the repository
owner's existing GitHub account. A second GitHub account is not required.

Grant access only to `Akshayshetye37/Aurelia-apk` with:

- **Actions: Read and write** — manage repository and environment Actions secrets.
- **Administration: Read-only** — inspect the environment's reviewer and deployment-branch policy.

Do not grant Contents, Administration write, organization-wide access, or
unrelated repository permissions. Prefer an expiration of one day.

Add the token as the environment secret
`AURELIA_SECRETS_ADMIN_TOKEN` under:

Settings → Environments → `aurelia-qualification` → Environment secrets.

Do not add it as a repository secret. Confirm that the environment requires a
reviewer and its deployment branch policy allows exactly `main`. The workflow
fails closed if either condition is absent.

## Run the migration

1. Merge the reviewed migration workflow into `main` only after the PR's
   security review and required approval gates pass.
2. Confirm the `aurelia-qualification` environment is still restricted to
   `main` and has required reviewers.
3. Open Actions → **Move Aurelia release credentials into protected
   environment**.
4. Run it from `main` with `confirm_migration=true`.
5. The workflow copies the four repository secrets to distinct environment
   secret names, verifies that all four destination names exist, and only then
   deletes the repository-scoped copies.
6. On success, the workflow deletes the one-time administrator token from the
   environment. Revoke the fine-grained token from GitHub Developer Settings
   after the run as an additional cleanup step.

The source secrets are:

- `AURELIA_RELEASE_KEYSTORE_BASE64`
- `AURELIA_RELEASE_KEYSTORE_PASSWORD`
- `AURELIA_RELEASE_KEY_ALIAS`
- `AURELIA_RELEASE_KEY_PASSWORD`

The destination environment secrets are:

- `AURELIA_QUALIFICATION_RELEASE_KEYSTORE_BASE64`
- `AURELIA_QUALIFICATION_RELEASE_KEYSTORE_PASSWORD`
- `AURELIA_QUALIFICATION_RELEASE_KEY_ALIAS`
- `AURELIA_QUALIFICATION_RELEASE_KEY_PASSWORD`

If copying or destination verification fails, the workflow stops before
deleting repository-level credentials. GitHub does not return secret values
from its secret-list APIs; successful `gh secret set` responses plus the
destination metadata check are the verification available without exposing
secret contents.

This workflow does not itself sign an APK. Production signing remains blocked
until a separate main-controlled signing workflow is reviewed, installed on
`main`, and verified against the exact reviewed commit and successful
independent security checks.
