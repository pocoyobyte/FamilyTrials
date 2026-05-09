AUTH_TYPE: form-login
LOGIN_URL: <frontend>/login
USERNAME_FIELD_SELECTOR: input[name="username"]
PASSWORD_FIELD_SELECTOR: input[name="password"]
SUBMIT_SELECTOR: button[type="submit"]
USERNAME: admin
PASSWORD: admin123
POST_LOGIN_URL_PATTERN: /dashboard

# Notes for testing
- Backend exposes JSON login at POST /api/auth/login with body {"username","password"}.
- Successful login returns {access_token, token_type:"bearer", user:{username}}.
- Frontend stores access_token in localStorage under key `ghost_mirror_jwt`
  and sends it as `Authorization: Bearer <token>` header on all /api requests.
- 401 on any request triggers automatic redirect to /login (token cleared).
- Default dashboard landing is /dashboard/token.
