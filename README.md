# Movie Reviews API

A REST API for a movie catalog with user reviews and ratings, built with **Node.js, Express, TypeScript and MongoDB (Mongoose)**. Users are authenticated with **JWT**, the API is documented with **Swagger**, and the code is covered by **unit, integration and API tests**.

- Manage movies: add, edit, delete, search and view details (title, release year, genres, director, actors, description)
- Manage reviews: add, edit, delete and list reviews, each with a 1–10 rating and free text
- Movie details always show the number of reviews and the average rating
- Every review is analyzed by a local LLM: what it says about the acting, plot, directing, cinematography and music, whether it contains a spoiler, and whether the rating contradicts the text
- Users and permissions: register, log in, `user`/`admin` roles, ownership rules

## Tech stack

| Area               | Choice                                                          |
| ------------------ | --------------------------------------------------------------- |
| Runtime / language | Node.js ≥ 20, TypeScript 5 (strict)                             |
| Web framework      | Express 5                                                       |
| Database           | MongoDB with Mongoose 8                                         |
| Validation         | zod (strict schemas: unknown fields are rejected)               |
| Auth               | JWT (jsonwebtoken), passwords hashed with bcrypt                |
| LLM                | Local models through Ollama, structured output checked with zod |
| Docs               | OpenAPI 3 via swagger-jsdoc + swagger-ui-express                |
| Tests              | Jest + ts-jest, supertest, mongodb-memory-server                |
| Security headers   | helmet, cors                                                    |

## Getting started

Requirements: Node.js 20+ and a running MongoDB (local or Atlas). The tests don't need MongoDB.

```bash
npm install
cp .env.example .env          # then set JWT_SECRET and the ADMIN_* values
npm run seed:sample           # optional demo data: 3 users, 8 movies, 20 reviews (deletes all existing users, movies and reviews)
npm run seed:admin            # creates the first admin from ADMIN_* (safe to re-run; run it after seed:sample)
npm run dev                   # http://localhost:3000, Swagger at http://localhost:3000/api-docs
```

Demo users created by `seed:sample`: `admin_demo@example.com` (admin), `alice@example.com`, `bob@example.com`, all with password `password123`.

### Review analysis with a local model

`.env.example` selects `ANALYSIS_STRATEGY=basic`, the version I chose in the [comparison report](docs/comparison-report.pdf). It needs [Ollama](https://ollama.com):

```bash
ollama pull gemma4:12b        # about 8 GB; analyzes the reviews
ollama pull qwen3.5:9b        # optional; only for `npm run eval:judge`
```

Without Ollama, reviews are still saved, and their analysis waits until it runs. To work without a model, set `ANALYSIS_STRATEGY=rules`. Reviews from before this feature are analyzed in the background after the server starts.

### Scripts

| Script                                                | What it does                                     |
| ----------------------------------------------------- | ------------------------------------------------ |
| `npm run dev`                                         | Start with auto-reload (tsx)                     |
| `npm run build` / `npm start`                         | Compile to `dist/` and run the compiled server   |
| `npm test`                                            | All tests (unit + integration + API)             |
| `npm run test:unit` / `test:integration` / `test:api` | One layer only                                   |
| `npm run test:coverage`                               | All tests with a coverage report                 |
| `npm run seed:admin`                                  | Create or promote the admin from `.env`          |
| `npm run seed:sample`                                 | Load demo data (refuses to run in production)    |
| `npm run eval`                                        | Compare the analyzers on the labelled reviews    |
| `npm run eval:judge`                                  | A second model checks quotes and spoiler reasons |
| `npm run lint` / `npm run format`                     | ESLint / Prettier                                |

### Environment variables

The server checks these at startup and refuses to start with a clear message if one is missing or malformed.

| Name                                              | Default                  | Purpose                                                                                                                                                |
| ------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PORT`                                            | `3000`                   | HTTP port                                                                                                                                              |
| `MONGODB_URI`                                     | —                        | MongoDB connection string                                                                                                                              |
| `JWT_SECRET`                                      | —                        | Secret for signing tokens, at least 32 characters (`openssl rand -hex 32`)                                                                             |
| `JWT_EXPIRES_IN`                                  | `1h`                     | Token lifetime: a number of seconds (`3600`) or a duration (`15m`, `1h`, `7d`)                                                                         |
| `AUTH_RATE_LIMIT`                                 | `20`                     | Max account requests (login, register, profile update, password change, account deletion) per client IP per 15 minutes                                 |
| `CORS_ORIGIN`                                     | `*`                      | `*` or a comma-separated list of allowed browser origins                                                                                               |
| `TRUST_PROXY`                                     | `false`                  | Set to `1` (the number of proxies) behind a reverse proxy, so rate limiting sees each client's real IP. `true` is refused: clients could fake their IP |
| `ANALYSIS_STRATEGY`                               | `rules`                  | How reviews are analyzed: `rules`, `basic`, `few_shot` or `steps`                                                                                      |
| `OLLAMA_URL`                                      | `http://127.0.0.1:11434` | Address of the Ollama server                                                                                                                           |
| `OLLAMA_MODEL`                                    | `gemma4:12b`             | Model that analyzes the reviews                                                                                                                        |
| `LLM_TIMEOUT_MS`                                  | `120000`                 | Longest wait for one model answer, at most `240000`                                                                                                    |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | —                        | Used only by `seed:admin`                                                                                                                              |

## API overview

Full, interactive documentation: **`/api-docs`** (Swagger UI), raw spec at **`/api-docs.json`**. To call protected endpoints in Swagger: register or log in, copy the `token`, click **Authorize** and paste it.

| Method | Path                           | Auth            | Description                                                              |
| ------ | ------------------------------ | --------------- | ------------------------------------------------------------------------ |
| POST   | `/api/auth/register`           | –               | Register (role is always `user`)                                         |
| POST   | `/api/auth/login`              | –               | Log in, returns `{ user, token }`                                        |
| GET    | `/api/auth/me`                 | user            | Current user                                                             |
| PATCH  | `/api/auth/me`                 | user            | Change your username and/or email                                        |
| GET    | `/api/auth/me/reviews`         | user            | Your own reviews, newest first (paginated)                               |
| PATCH  | `/api/auth/me/password`        | user            | Change your password (old tokens stop working)                           |
| POST   | `/api/auth/logout`             | user            | Log out everywhere (revokes all your tokens)                             |
| DELETE | `/api/auth/me`                 | user            | Delete your account and reviews (not for admins)                         |
| GET    | `/api/movies`                  | –               | Search/list movies (filters, sort, pagination)                           |
| POST   | `/api/movies`                  | user            | Add a movie (caller becomes its creator)                                 |
| GET    | `/api/movies/:id`              | –               | Movie details incl. `reviewCount`, `averageRating` and `analysisSummary` |
| PATCH  | `/api/movies/:id`              | creator / admin | Edit a movie                                                             |
| DELETE | `/api/movies/:id`              | creator / admin | Delete a movie and its reviews                                           |
| GET    | `/api/movies/:movieId/reviews` | –               | List a movie's reviews, newest first                                     |
| POST   | `/api/movies/:movieId/reviews` | user            | Review a movie (one per user per movie)                                  |
| GET    | `/api/reviews/:id`             | –               | One review                                                               |
| PATCH  | `/api/reviews/:id`             | author          | Edit your review                                                         |
| DELETE | `/api/reviews/:id`             | author / admin  | Delete a review                                                          |
| POST   | `/api/reviews/:id/analysis`    | admin           | Analyze a review again                                                   |
| GET    | `/api/users`                   | admin           | List users                                                               |
| GET    | `/api/users/:id`               | admin           | One user                                                                 |
| PATCH  | `/api/users/:id/role`          | admin           | Change a user's role (not your own)                                      |
| DELETE | `/api/users/:id`               | admin           | Delete a user and their reviews (not yourself)                           |
| GET    | `/api/health`                  | –               | Health check (503 while the database is disconnected)                    |

Search example: `GET /api/movies?title=matrix&genre=Sci-Fi&yearFrom=1990&yearTo=2010&minRating=8&sort=-averageRating&page=1&limit=10`

## Project structure

The code is split by feature. Inside each feature, responsibilities are separated: **routes** (URL + middleware wiring) → **controller** (HTTP in/out only) → **service** (business rules, no `req`/`res`) → **model** (Mongoose), with a **schemas** file for zod validation.

```
src/
  app.ts                  createApp(): middleware, routes, Swagger, error handling (no DB connection)
  server.ts               connects to MongoDB and starts listening
  config/                 env (validated process.env), db connect/disconnect
  middlewares/            authenticate, requireRole, validate, errorHandler, notFound
  modules/
    auth/                 register/login/me, password hashing, JWT helpers
    users/                User model, admin user management
    movies/               Movie model, CRUD, search (buildMovieFilter + listMovies)
    analysis/          the four analyzers, prompts, background worker, summary per movie
    reviews/              Review model, CRUD, rating recalculation
  llm/                 LLMClient interface and its Ollama implementation
  docs/swagger.ts         OpenAPI definition (per-route docs live in *.routes.ts)
  seed/sampleData.ts      demo data used by seed:sample (tested)
  utils/                  AppError, pagination, permissions, escapeRegex, toJSON
  types/express.ts        Request.user / Request.valid typings
scripts/                  seed-admin.ts, seed-sample.ts
evals/                 labelled reviews, metrics, eval runner, LLM judge, saved results
docs/                  comparison report (Hebrew)
tests/
  unit/                   pure functions and middlewares, no database
  integration/            services + real Mongoose models on an in-memory MongoDB
  api/                    HTTP requests through supertest against createApp()
  helpers/                in-memory DB lifecycle, factories, mocks
```

## Testing

| Layer       | Folder              | What it checks                                                                                                                                           |
| ----------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `tests/unit`        | Validation schemas, error mapping, env parsing, JWT and password helpers, permission rules, search filter building, middlewares with mocked dependencies |
| Integration | `tests/integration` | Services against a real (in-memory) MongoDB: rating arithmetic, one-review-per-user, cascades, unique indexes, demo data                                 |
| API         | `tests/api`         | Real HTTP through supertest: status codes, response bodies, the full permission matrix, rate limiting, CORS, Swagger coverage of every route             |

```bash
npm test               # all layers
npm run test:coverage  # with coverage; the run fails below 90% lines
npm run lint           # ESLint (typescript-eslint)
npm run format:check   # Prettier
```

`mongodb-memory-server` starts one throwaway MongoDB for the whole run, and each test file gets its own database on it, so no database setup is needed. `npm run test:unit` uses its own config and doesn't start MongoDB at all. GitHub Actions runs lint, formatting, the build and the tests with coverage on every push.

No test needs a real model: a stub implements `LLMClient`, and the Ollama client is tested against a small local HTTP server.

### Evaluating the analyzers

Tests check that the code works; evals check how good the answers are. The dataset has 20 reviews for improving the prompts (`dev`) and 40 for the final measurement (`test`), with labels checked by hand ([labelling guide](evals/LABELING.md)). The results are in the [comparison report](docs/comparison-report.pdf).

```bash
npm run eval -- --split dev --limit 5 --runs 1        # quick look, about a minute
npm run eval -- --split test --mistakes               # every strategy, 3 runs, and what each got wrong
npm run eval:judge -- --split test                    # the second model checks quotes and reasons
npm run eval -- --split dev --strategy rules --gate   # fails if aspect accuracy dropped; runs in CI
```

An interrupted eval continues where it stopped, and a changed prompt, model, model setting, review or answer-processing code is measured again.

### How TDD was applied

Each feature started from a failing test that I ran and watched fail for the expected reason, then the minimal code to make it pass, then a full-suite run.

- **First build (the commits up to `117e9de`):** each commit holds one feature's tests and its implementation together, so `git log` shows one commit per feature, not separate red and green steps.
- **Since the external code review:** the red and green steps are separate commits. The failing tests are committed first (`test: … (red)`), then the fix (`fix: … (green)` / `feat: … (green)`), so you can check out a red commit and see the tests fail.
- **Coverage-only commits:** commits that only add tests for behaviour that already worked (for example the full permission matrix) are labelled as coverage, not as red/green.

## Design decisions

The assignment leaves many details open on purpose. These are the decisions I made, each with its reason.

**Roles.** There are two roles: `user` (the default at registration) and `admin`. Nobody can register as an admin. The first admin is created by `npm run seed:admin` from env vars. If an account with that email already exists, the script promotes it and resets its username and password to the configured ones, so nobody can claim the admin email in advance. _Reason: self-registered admins would defeat the permission system._

**Who can do what:**

| Action                                                                                             | Anonymous | User               | Owner        | Admin                             |
| -------------------------------------------------------------------------------------------------- | --------- | ------------------ | ------------ | --------------------------------- |
| List, search or view movies and reviews                                                            | ✅        | ✅                 | ✅           | ✅                                |
| Create a movie                                                                                     | ❌ 401    | ✅                 | —            | ✅                                |
| Edit or delete a movie                                                                             | ❌ 401    | ❌ 403             | ✅ (creator) | ✅                                |
| Create a review                                                                                    | ❌ 401    | ✅ (one per movie) | —            | ✅                                |
| Edit a review                                                                                      | ❌ 401    | ❌ 403             | ✅ (author)  | ❌ 403                            |
| Delete a review                                                                                    | ❌ 401    | ❌ 403             | ✅ (author)  | ✅ (moderation)                   |
| View or edit own profile, list own reviews, change password, log out (`/auth/me…`, `/auth/logout`) | ❌ 401    | ✅                 | —            | ✅                                |
| Delete own account (`DELETE /auth/me`)                                                             | ❌ 401    | ✅                 | —            | ❌ 400 (keeps at least one admin) |
| List users, change a role, delete a user                                                           | ❌ 401    | ❌ 403             | —            | ✅                                |

_Reason: reading is public, like IMDb. Writing needs an identity. An admin can moderate (delete) a review but can't put words in someone's mouth (edit it)._

**Ownership is stored.** `Movie.createdBy` and `Review.user` hold the user's ObjectId. Clients can never set them: the service takes them from the JWT. _Reason: the assignment asks about exactly this, and ownership checks depend on it._

**One review per user per movie.** A unique index on `{movie, user}`. A second attempt returns 409. _Reason: otherwise one user could stuff the average._

**Rating scale.** An integer from 1 to 10. `averageRating` is rounded to 1 decimal and is `null` while the movie has no reviews. _Reason: "no reviews yet" is not the same as a bad rating; with `0`, an unrated movie would rank below one rated 1/10._

**Stored aggregates.** `Movie.reviewCount` and `Movie.averageRating` are kept on the movie document. `recalculateMovieRating(movieId)` runs a `$group` aggregate after every review create, update or delete, so the stored values are always the true values, never incremented by hand. _Reason: the movie list can sort by rating and show counts without a `$lookup` on every request._

**Cascades.** Deleting a user removes the account first, so its tokens stop working before its reviews are cleaned up.

- Deleting a movie also deletes its reviews.
- Deleting a user also deletes that user's reviews and recalculates the affected movies. Their movies stay, with `createdBy` still pointing at the deleted id.

_Reason: a movie in the catalog is shared content; a review is personal._

**Movie fields:**

| Field                          | Rule                                                                                                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`                        | Required, trimmed, 1–200 chars                                                                                                                                                                     |
| `releaseYear`                  | Required, integer from 1888 to the current year + 5                                                                                                                                                |
| `genres`                       | Required, 1–5 values from a fixed list: Action, Adventure, Animation, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Sci-Fi, Thriller, War, Western |
| `director`                     | Required, 1–100 chars                                                                                                                                                                              |
| `actors`                       | Array of strings, each 1–100 chars, at most 50, no repeats, default `[]`                                                                                                                           |
| `description`                  | Up to 2000 chars, default `''`                                                                                                                                                                     |
| `createdBy`                    | Server-set                                                                                                                                                                                         |
| `reviewCount`, `averageRating` | Server-set                                                                                                                                                                                         |
| `createdAt`, `updatedAt`       | Server-set (timestamps)                                                                                                                                                                            |

Genres can't repeat within a movie. `{title, releaseYear}` is unique regardless of letter case ("The Matrix" and "the matrix" from 1999 are the same movie), and a duplicate returns 409. _Reason: the assignment says "genre", but real movies have several. A fixed list makes filtering reliable._

**Review fields.**

| Field                    | Rule                            |
| ------------------------ | ------------------------------- |
| `movie`                  | Server-set, from the URL        |
| `user`                   | Server-set, from the JWT        |
| `rating`                 | Required, integer from 1 to 10  |
| `text`                   | Required, trimmed, 1–2000 chars |
| `createdAt`, `updatedAt` | Server-set (timestamps)         |

A review is returned with `user` populated as `{id, username}`.

**User fields:**

| Field                    | Rule                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| `username`               | Unique (case-insensitive: `alice` and `ALICE` count as the same), 3–30 chars, `^[a-zA-Z0-9_]+$` |
| `email`                  | Unique, stored lowercase, valid email, at most 254 chars                                        |
| `passwordHash`           | bcrypt, cost 10, `select: false`, never serialized                                              |
| `role`                   | `user` or `admin`                                                                               |
| `createdAt`, `updatedAt` | Timestamps                                                                                      |

The password must be at least 8 characters and at most 72 bytes, and can't be only spaces. bcrypt ignores everything after byte 72, and a Hebrew letter takes 2 bytes, so the limit counts bytes (about 36 Hebrew letters), not characters.

**Your own account.** Any user can change their username or email (`PATCH /api/auth/me`; a taken one returns 409), list their own reviews (`GET /api/auth/me/reviews`), change their password (`PATCH /api/auth/me/password`, needs the current password), log out everywhere (`POST /api/auth/logout`) and delete their account with their reviews (`DELETE /api/auth/me`, needs the password). Admins can't delete their own account. _Reason: user management means users can manage themselves, not only be managed by an admin; the admin rule keeps the system from ending up with no admin._

**JWT.** Payload `{ sub: userId, ver: tokenVersion }`, signed with HS256 using `JWT_SECRET`, with expiry `JWT_EXPIRES_IN` (default `1h`). The header must be exactly `Bearer <token>` (the word `Bearer` in any letter case). The `authenticate` middleware loads the user from the database on every request, which means:

- a deleted user's token returns 401;
- a role change takes effect immediately, because the role is not trusted from the token;
- logout and password changes increase the user's `tokenVersion`, so every older token returns 401.

When `seed:admin` takes over an existing account with the admin email, it also bumps `tokenVersion`, so whoever registered that email first loses access immediately.

There are no refresh tokens (YAGNI for this assignment). Login, register, profile update, password change and account deletion are rate-limited per client IP (`AUTH_RATE_LIMIT`, 429 when exceeded). Behind a reverse proxy, set `TRUST_PROXY` so the limit applies per real client, not per proxy.

**Search and pagination.** `GET /api/movies` accepts the parameters below. Anything unknown, blank (`?minRating=`) or out of range returns 400.

| Parameter            | Meaning                                                                                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`              | Case-insensitive substring; regex-escaped                                                                                                                                                                                                   |
| `genre`              | One genre from the list                                                                                                                                                                                                                     |
| `director`           | Case-insensitive substring                                                                                                                                                                                                                  |
| `actor`              | Case-insensitive substring match on any actor                                                                                                                                                                                               |
| `year`               | Exact year                                                                                                                                                                                                                                  |
| `yearFrom`, `yearTo` | Inclusive year range (`yearFrom` must not be after `yearTo`; can't be combined with `year`)                                                                                                                                                 |
| `minRating`          | Number from 0 to 10. Any value, even 0, leaves out movies without reviews                                                                                                                                                                   |
| `sort`               | One of `title`, `-title`, `releaseYear`, `-releaseYear`, `averageRating`, `-averageRating`, `reviewCount`, `-reviewCount`, `createdAt`, `-createdAt`. Default: `-createdAt`. Movies without reviews always come last when sorting by rating |
| `page`               | 1–100000, default 1                                                                                                                                                                                                                         |
| `limit`              | 1–100, default 20                                                                                                                                                                                                                           |

Review lists use `page` and `limit` the same way and are sorted newest first.

**Response shapes:**

| Case              | Shape                                                          |
| ----------------- | -------------------------------------------------------------- |
| Single resource   | The resource JSON directly, with `id` (not `_id`) and no `__v` |
| List              | `{ data: T[], page, limit, total, totalPages }`                |
| Register or login | `{ user, token }`                                              |
| Delete            | 204 with no body                                               |
| Any error         | `{ error: { code, message, details? } }`                       |

Error codes:

| Code                | Status                           |
| ------------------- | -------------------------------- |
| `VALIDATION_ERROR`  | 400                              |
| `INVALID_ID`        | 400                              |
| `UNAUTHORIZED`      | 401                              |
| `FORBIDDEN`         | 403                              |
| `NOT_FOUND`         | 404                              |
| `CONFLICT`          | 409                              |
| `PAYLOAD_TOO_LARGE` | 413 (body over 100 KB)           |
| `TOO_MANY_REQUESTS` | 429 (login/register rate limit)  |
| `INTERNAL_ERROR`    | 500 (no stack trace in the body) |

A Mongo duplicate-key error (11000) becomes `CONFLICT`. A Mongoose `CastError` becomes `INVALID_ID`. A malformed JSON body becomes `VALIDATION_ERROR`. Other client errors from body parsing (such as an unsupported encoding) keep their 4xx status.

**Login failures.** A wrong email and a wrong password both return 401 with the same message, `"Invalid email or password"`, and take the same time (an unknown email is still checked against a dummy bcrypt hash). _Reason: no user enumeration at login. Registration does reveal that an email is taken (409), which every sign-up form without email verification has to do._

**Admin self-protection.** An admin can't change their own role or delete themselves; both return 400. _Reason: otherwise the system could end up with no admin._

## Review analysis decisions

| Question                                | Decision                                                                                                    | Reason                                                                                                                                                                             |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which versions?                         | `rules` (A), `basic` (B), and both forms of C: `few_shot` and `steps`                                       | The assignment allows examples or explicit steps, and building both shows which one helps                                                                                          |
| During the save or in the background?   | Background. The review is saved at once with `analysis.status: pending`                                     | The model takes seconds, and a review must be saved even when it is down                                                                                                           |
| What is the queue?                      | Fields on the review in MongoDB and one worker inside the server                                            | Survives a restart and needs no extra service; one local model gains little from parallel requests                                                                                 |
| The text is edited                      | The old analysis is removed and the new text is analyzed. A late answer about the old text is thrown away   | An analysis of other words would be wrong                                                                                                                                          |
| Only the rating is edited               | Only the mismatch is computed again, without the model                                                      | The text still means the same                                                                                                                                                      |
| What is computed in code?               | The rating mismatch, checking quotes, the summary per movie, status and times                               | It is exact, free and testable. The model never sees the rating, so it can't be influenced by it                                                                                   |
| When does a rating contradict the text? | 7 or more with a negative opinion, or 4 or less with a positive one                                         | Mixed and neutral reviews can fit any rating. The assignment's example, a 5 for a review full of complaints, is the top of a 1–5 scale; on our 1–10 scale a 5 is a middling rating |
| What is a spoiler?                      | Revealing an ending, a twist or a death. The premise is not a spoiler                                       | A trailer shows the premise too                                                                                                                                                    |
| The quote isn't in the review           | The aspect becomes `not_mentioned`                                                                          | A claim without evidence isn't shown                                                                                                                                               |
| The answer is invalid                   | One more try that includes the error, then `failed`. An admin can start it again                            | Without the error, the same question gets the same answer                                                                                                                          |
| The model is down                       | The review stays `pending` and is tried again after 1, 5 and then every 30 minutes                          | An outage must not lose reviews                                                                                                                                                    |
| Ollama refuses the request (HTTP 400)   | Three tries (after 1 and 5 minutes), then `failed`; an admin can queue the review again                     | It may be a wrong setting, and one mistake must not fail the whole queue at once. No access (401, 403) or a missing model (404) counts as down                                     |
| Fall back to `rules` on failure?        | No                                                                                                          | It would silently mix two levels of quality in one summary                                                                                                                         |
| What do users see without an analysis?  | The status, and in the movie summary how many of the reviews were analyzed                                  | Missing data should be visible                                                                                                                                                     |
| Reviews from before this feature        | Analyzed after the server starts                                                                            | No migration is needed                                                                                                                                                             |
| Can a review give the model orders?     | It is sent as data, separately from the instructions, and the answer can only have the fields of the schema | Reviews are written by strangers                                                                                                                                                   |

## Known limitations

- **One server only.** The analysis worker runs inside the server. Two servers would do some analyses twice (the result stays correct), so running several needs a lock or a separate worker.
- **Small evaluation set.** With 40 test reviews, one review is 2.5%, so small gaps between versions prove nothing. The reviews were written with AI for this project, and real ones are messier.
- **A quote can lose its negation.** The prompt asks for the shortest quote, so "I can't say the acting was good" may be shown as "acting was good", although the verdict is right. I found it in the test set, so I report it instead of tuning the prompt to it.
- **The keyword analyzer reads only English.** Hebrew reviews need one of the model versions.
- **No transactions.** Deletes and rating updates run as separate MongoDB operations, because transactions need a replica set and the assignment uses a single local MongoDB. If two reviews of the same movie are saved at exactly the same moment, its stored average can be off until the next review change.
- **`DELETE /api/auth/me` takes a JSON body** (the password confirmation). HTTP allows a body on DELETE but gives it no defined meaning, so some proxies and clients drop it. Swagger UI, curl and supertest send it fine; a later version could move the confirmation to a header or a `POST /api/auth/me/delete`.
- **Two reads per authenticated profile request.** `authenticate` loads the user to check the token, and `GET /api/auth/me` loads it again to return it. It's one extra lookup by `_id`, which costs about a millisecond, so I kept the layers separate.
- **Two admins acting on each other.** An admin can't demote or delete themselves, but two admins who demote each other at the same moment could leave none. `npm run seed:admin` restores one.
- **Changing your email doesn't ask for the password.** There is no password reset by email, so a stolen token can't be turned into a takeover this way; changing the password or deleting the account does ask for it.
- **Search uses regular expressions.** Title, director and actor search are case-insensitive substring matches, which MongoDB can't serve from an index (sorting can: every sort option is backed by an index, except the rating sort, which has to put unrated movies last). There is also no rate limit on public reads. That's fine for a course-sized catalog.
- **Dependencies.** Mongoose 8 is pinned to MongoDB driver 6.22, which fixes the advisory about leaked database replies. One advisory remains: a malicious DNS record for a `mongodb+srv://` address can redirect database traffic (fixed in driver 7). Mongoose 9 brings driver 7, but that driver currently fails inside Jest's sandbox, so the upgrade waits. `npm audit` also lists zod (oversized arrays; request bodies are capped at 100 KB and every array has a small maximum) and swagger-jsdoc's glob (it only reads the project's own route files at startup).
