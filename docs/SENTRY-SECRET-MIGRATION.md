# Sentry upload credential isolation

Candidate-branch workflows must never receive `SENTRY_AUTH_TOKEN`. The candidate Sentry runtime APK workflow builds and uploads a debug APK without a Sentry upload credential.

Source-map upload runs only from protected `main` and uses the `aurelia-qualification` GitHub Environment. The environment must be restricted to `main` and contain the environment secret `AURELIA_SENTRY_AUTH_TOKEN`.

## Required one-time GitHub settings change

1. Open **Settings → Environments → aurelia-qualification**.
2. Confirm its deployment branch policy allows only `main` and its required-reviewer policy remains enabled.
3. Add environment secret `AURELIA_SENTRY_AUTH_TOKEN` with the existing Sentry auth token value.
4. Delete the repository-level `SENTRY_AUTH_TOKEN` secret from **Settings → Secrets and variables → Actions**.

Do not put the Sentry auth token in a repository-level secret. A branch-controlled workflow can be edited by a branch writer; repository-level secrets are available to workflows running on that branch. The environment secret is protected by the environment's main-only deployment policy.

The public Sentry DSN remains a build-time client configuration value and is not an authentication secret.
