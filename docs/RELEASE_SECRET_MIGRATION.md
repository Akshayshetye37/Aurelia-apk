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
5. The workflow copies the four signing secrets and the repository-scoped
   Sentry auth token to distinct environment secret names, verifies that all
   five destination names exist, and only then deletes the repository-scoped
   copies.
6. On success, the workflow deletes the one-time administrator token from the
   environment. Revoke the fine-grained token from GitHub Developer Settings
   after the run as an additional cleanup step.

The source secrets are:

- `AURELIA_RELEASE_KEYSTORE_BASE64`
- `AURELIA_RELEASE_KEYSTORE_PASSWORD`
- `AURELIA_RELEASE_KEY_ALIAS`
- `AURELIA_RELEASE_KEY_PASSWORD`
- `SENTRY_AUTH_TOKEN` (migrated to the environment-only name below)

The destination environment secrets are:

- `AURELIA_QUALIFICATION_RELEASE_KEYSTORE_BASE64`
- `AURELIA_QUALIFICATION_RELEASE_KEYSTORE_PASSWORD`
- `AURELIA_QUALIFICATION_RELEASE_KEY_ALIAS`
- `AURELIA_QUALIFICATION_RELEASE_KEY_PASSWORD`
- `AURELIA_SENTRY_AUTH_TOKEN`

The public DSN `AURELIA_SENTRY_DSN` remains repository-scoped because it is a
public ingestion endpoint, not an authentication credential. The Sentry auth
token is moved to the protected environment and removed from repository scope.

If copying or destination verification fails, the workflow stops before
deleting repository-level credentials. GitHub does not return secret values
from its secret-list APIs; successful `gh secret set` responses plus the
destination metadata check are the verification available without exposing
secret contents.

This workflow does not itself sign an APK. Qualification signing is handled by
`.github/workflows/trusted-release-signing.yml`, which is main-controlled and
must reach protected `main` before it can be dispatched. The signer builds the
exact approved candidate SHA with the public Sentry DSN, carries that build's
source maps alongside the unsigned APK, verifies their checksums, and uploads
those exact maps to the matching Sentry release only after APK signature
verification. The Sentry auth token is exposed only to the upload step and is
never passed as a command-line argument.

The `aurelia-qualification` environment is used for this qualification flow.
The separate `aurelia-production-release` environment is not used by this
workflow and must not be treated as production-release approval until its own
reviewer and deployment restrictions are configured.

## Trusted qualification signing workflow

The candidate branch also contains
`.github/workflows/trusted-release-signing.yml`. It is intentionally
main-controlled and is not dispatchable for a usable signing run until the
workflow has been merged into protected `main`.

Because the workflow is installed on `main` before dispatch, it requires PR
#118 to be closed as merged into `main` (not merely open), the requested
40-character SHA to equal the exact merged PR head, and a current approval
from someone other than the PR author for that exact SHA. It also
requires the repository-owned `contract-tests`, `compile-native`, and
`npm-audit` check runs for that SHA to have completed successfully.

The build job checks out that exact SHA and creates an unsigned release APK
without any signing credentials. The separate signing job runs from the
main-controlled workflow, waits on the `aurelia-qualification` environment,
downloads only the unsigned artifact from the same workflow run, verifies its
SHA-256, package identity and 16 KB alignment, then signs it with the four
environment-scoped secrets. It verifies the resulting signer SHA-1 against
the registered Aurelia Android OAuth identity before publishing a
qualification APK artifact. The keystore is never uploaded, and the signing
job does not check out or execute candidate code.

This is a qualification artifact workflow, not a Play Store publishing
workflow. It does not bypass required environment reviewers. The PR must receive its required independent approval before merge. Signing
remains fail-closed until that approval is recorded, the PR is merged, the
environment secrets are migrated, and the protected environment settings are
verified.
