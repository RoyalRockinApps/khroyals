#!/usr/bin/env bash
# Let the "Google Play build" workflow upload to Google Play without a stored key. Once per school, in Google Cloud
# Shell (https://shell.cloud.google.com) signed in as whoever owns the Play account:
#
#   [SCHOOL=wca] [PROJECT=my-project-id] bash scripts/play_access.sh
#
# It makes a service account and has Google accept this repository's own proof of which run is asking (Workload
# Identity Federation): only the google-play-<school> environment, only on main. Safe to run again. Nothing it makes
# or prints is a secret. Then invite the service account in Play Console (DEVELOPING.md → Google Play).
set -euo pipefail

school="${SCHOOL:-khroyals}"
project="${PROJECT:-net-play-$school}"
repo="RoyalRockinApps/khroyals"
repo_id=1420001764   # stays the same if the repository is renamed or moved
environment="google-play-$school"
account="play-upload-$school"
email="$account@$project.iam.gserviceaccount.com"
pool="github"
provider="$school-play"

g() { gcloud "$@" --project="$project" --quiet; }

gcloud projects describe "$project" >/dev/null 2>&1 || gcloud projects create "$project" --name="Play publishing"
g services enable androidpublisher.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com
g iam service-accounts describe "$email" >/dev/null 2>&1 ||
  g iam service-accounts create "$account" --display-name="Google Play uploads ($school)"
g iam workload-identity-pools describe "$pool" --location=global >/dev/null 2>&1 ||
  g iam workload-identity-pools create "$pool" --location=global --display-name="GitHub"
g iam workload-identity-pools providers describe "$provider" --location=global --workload-identity-pool="$pool" >/dev/null 2>&1 ||
  g iam workload-identity-pools providers create-oidc "$provider" --location=global --workload-identity-pool="$pool" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.environment=assertion.environment" \
    --attribute-condition="assertion.repository_id == '$repo_id' && assertion.environment == '$environment' && assertion.ref == 'refs/heads/main'"
number="$(gcloud projects describe "$project" --format='value(projectNumber)')"
# A new service account can take a moment to be known.
for try in 1 2 3 4 5 6; do
  g iam service-accounts add-iam-policy-binding "$email" --role=roles/iam.workloadIdentityUser \
    --member="principalSet://iam.googleapis.com/projects/$number/locations/global/workloadIdentityPools/$pool/attribute.environment/$environment" >/dev/null && break
  [ "$try" = 6 ] && exit 1
  sleep 10
done

cat <<DONE

Done. Two more things:

1) On a computer signed in to GitHub (gh auth status):

gh variable set GOOGLE_WORKLOAD_IDENTITY_PROVIDER --env $environment --repo $repo --body "projects/$number/locations/global/workloadIdentityPools/$pool/providers/$provider"
gh variable set GOOGLE_PLAY_SERVICE_ACCOUNT --env $environment --repo $repo --body "$email"

2) Play Console → Users and permissions → Invite new users:
   $email
   App permissions: this app, "Release apps to testing tracks" only.
DONE
