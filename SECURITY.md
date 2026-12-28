# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 0.2.x | ✅ |
| 0.1.x | ❌ |

## Reporting a vulnerability

Please **do not open a public issue** for security vulnerabilities. Report privately
via GitHub Security Advisories on this repository (or contact the maintainers directly).
Include reproduction steps, affected version, and impact.

## Security design notes

- **No secrets in source or config**: API credentials use `${ENV_VAR}` placeholders in
  `config/api.json`, resolved at runtime from environment variables.
- **Secret redaction**: `ApiClient` masks resolved secret values and sensitive query
  parameters (`token`, `api_key`, `access_token`, `password`, `key`) in error messages.
  CI logs and HTML/JUnit reports do not print raw request bodies.
- **Masking test data**: `beforeEach` hooks and `resetApp` clear app data between
  scenarios; avoid committing real user credentials, tokens, or PII in test scenarios
  or locator fixtures.
- **Device access**: Android devices require USB debugging / ADB authorization; iOS
  real devices require Xcode signing and Developer Mode. Only connect devices you own
  or are authorized to test.
- **Local execution**: by default all automation runs locally; `APPIUM_URL` and API
  endpoints only send data to hosts you configure.
