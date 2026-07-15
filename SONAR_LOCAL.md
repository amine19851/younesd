# Local SonarCloud Measurement

This repository is configured to allow running the SonarCloud analysis locally to preview the "New Code Duplication %", "Security Rating", and other quality metrics _before_ pushing to GitHub.

## Prerequisites

You must have your private `SONAR_TOKEN` ready. Do **NOT** hardcode this token in any file and do **NOT** commit it.

## How to Run

1. Open PowerShell and set the environment variable:
   ```powershell
   $env:SONAR_TOKEN="<my token>"
   ```
2. Run the analysis against PR #30:
   ```powershell
   npm run sonar:pr
   ```
   _(Or use `npm run sonar:branch` if you want to scan a different branch without PR context.)_

## Reading the Results

At the end of the scan, the console will print a URL to the SonarCloud dashboard (e.g., `https://sonarcloud.io/dashboard?id=amine1788_younesd&pullRequest=30`).

Click that link to view:

- **New Code Duplication %** (ensure it is < 3%)
- **Security Rating** (ensure it is A)
- **Duplicated Blocks** (exact pairs of duplicated code)
- **Security RSPEC** (specific security vulnerabilities detected)
