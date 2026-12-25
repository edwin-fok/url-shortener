# URL Shortener API

This is a REST API that turns long links into short codes. Visiting a short link redirects to the original address and counts the click.

Built with TypeScript, Node.js, Hono, PostgreSQL and Drizzle ORM, and tested with Vitest.

## How It Works

1. You send a long URL, an optionally a custom `alias` and `expiresAt` timestamp to the API.
2. It checks the inputs are valid, uses your custom alias or generates a random 7-character code, and saves the link in PostgreSQL.
3. Anyone who visits `/<code>` is redirected to the original URL. The click count is incremented upon each visit.

Random codes use lowercase letters and digits (`a-z`, `0-9`), and each code is unique. If a random code collides with an existing one, the API retries with a fresh code.

## Getting Started

Node.js and PostgreSQL must be installed.

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create the databases, one for development and one for tests:
   ```bash
   createdb url_shortener
   createdb url_shortener_test
   ```
3. Copy `.env.example` to `.env`, then fill in both connection strings.
4. Create the tables in each database:
   ```bash
   npx drizzle-kit push
   DATABASE_URL="postgres://USER@localhost:5432/url_shortener_test" npx drizzle-kit push
   ```
5. Start the server at `http://localhost:3000`:
   ```bash
   npm run dev
   ```

## Running Tests

```bash
npm test
```

The tests use the separate test database and clear it between tests. The tests never touch development data.

## API

| Method | Path | Purpose | Success Code |
|--------|------|--------------|---------|
| `POST` | `/links` | Creates a short link | `201` |
| `GET` | `/:code` | Redirects and counts a click | `302` |
| `GET` | `/links/:code/stats` | Returns the link's URL, clicks, creation date, and expiration date | `200` |
| `DELETE` | `/links/:code` | Deletes the link | `204` |

All errors use the same JSON shape: `{ "error": "message" }`.

### Create a link

```bash
curl -X POST http://localhost:3000/links \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com"}'
```

```json
{ "code": "ab3xk9q", "shortUrl": "http://localhost:3000/ab3xk9q", "expiresAt": null }
```

You can also pass an optional `alias` and `expiresAt` ISO-8601 timestamp:
```bash
curl -X POST http://localhost:3000/links \
  -H "Content-Type: application/json" \
  -d '{"url":"[https://example.com](https://example.com)","alias":"my-brand","expiresAt":"2026-12-31T23:59:59.000Z"}'
```
  
```json
  { "code": "my-brand", "shortUrl": "http://localhost:3000/my-brand", "expiresAt": "2026-12-31T23:59:59.000Z" }
  ```

The URL is trimmed, must start with `http://` or `https://`, and can be up to 2048 characters. Any link that violates these conditions returns `400`.

The alias must contain 3-30 letters, digits, or hyphens. It must not start or end with a hyphen or used reserved words such as `links`. If the alias is invalid, a `400` error is returned. A `409` error is returned if the alias is already taken. If provided, `expiresAt` must be a valid future ISO timestamp string or else a `400` error is returned.

### Follow a link

```bash
curl -i http://localhost:3000/ab3xk9q
```

The response is `302` with a `Location: https://example.com` header. Code look-ups are not case sensitive. An unknown code returns `404` and an expired link returns `410` without incrementing the click count. Expired links remain stored to preserve stats history, and alias reservation. The link will only be removed when it is deleted via `DELETE /links/:code`.

### Get stats

```bash
curl http://localhost:3000/links/ab3xk9q/stats
```

```json
{ "url": "[https://example.com](https://example.com)", "clicks": 2, "createdAt": "2026-12-26T01:23:45.678Z", "expiresAt": null }
```

### Delete a link

```bash
curl -i -X DELETE http://localhost:3000/links/ab3xk9q
```

Returns `204` with no body. Deleting the same code again returns `404`.

### Rate limiting

`POST /links` allows 10 requests per minute for each IP address. Extra requests return a `429` and a `Retry-After` header that gives the remaining wait time in seconds.

## Configuration

Set these in `.env`.

| Variable | Purpose | Default |
|----------|---------|---------|
| `DATABASE_URL` | Development database | Required |
| `DATABASE_URL_TEST` | Test database | Required for tests |
| `RATE_LIMIT_MAX` | Requests allowed per window | `10` |
| `RATE_LIMIT_WINDOW_MS` | Window length in milliseconds | `60000` |

## Limitations

- Currently there are no accounts, so anyone who knows a code can delete that specific link.
- The rate limiter keeps its counts in memory. They reset when the server restarts and are not shared between servers.
- Behind a reverse proxy, every visitor can appear to share one IP address, and so share one limit.
- Submitting the same URL twice creates two separate links.
