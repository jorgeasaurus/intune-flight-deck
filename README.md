# Intune flight deck (web)

Live demo: https://intune-flight-deck.vercel.app (sample data)

Pushes to `main` deploy to production on Vercel.

Static app on Vercel. Each admin signs in with Microsoft; the browser calls Graph directly. No server, no secret.

Setup: open `/setup.html` on the deployment.

| Variable | Value |
|---|---|
| `ENTRA_CLIENT_ID` | App ID from `Register-App.ps1` |
| `ENTRA_TENANT_ID` | Tenant ID |
| `COMMAND_LEVEL` | `none` (default), `actions`, `destructive` |

They are read at build time, so redeploy after changing them. `COMMAND_LEVEL` controls what the page offers. The real limits are the Entra permissions and each admin's Intune role.

Sign-in works on the registered URL only, so preview deployments show the demo but cannot sign in.

Selecting a noncompliant device reads its `deviceCompliancePolicyStates` and names each failing setting and policy.

`npm install && npm run build` builds to `dist`. `npm test` runs the unit test suite (`node --test`). `npm run test:e2e` runs the Playwright browser sign-in smoke test against fake Microsoft endpoints (run `npx playwright install chromium` once first).
