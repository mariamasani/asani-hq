# Working rules for this repository

1. **Write tests for every improvement.** Each requested improvement or feature ships with tests that cover it.
2. **Keep the whole test suite under 5 minutes.** If a change would push total runtime past 5 minutes, speed up or restructure the tests before merging.
3. **Merge to production once tests pass.** After the full suite passes on the feature branch, merge the feature branch into the production branch and push it, so Cloudflare deploys it.
   - Production branch: `main` (unconfirmed; update this line if Cloudflare watches a different branch).
   - Never merge while any test is failing.
