# News Digest commands
# Run `make` or `make help` to see available targets

.DEFAULT_GOAL := help
.PHONY: ci ci-fix web-check deploy ssh db-clone usage usage-daily analytics \
        analytics-list analytics-q help

# Default window for the analytics queries; override with RUNS=N
RUNS ?= 30

## CI
ci: ## Run all checks (in Docker)
	bin/ci
ci-fix: ## Auto-fix style issues
	bin/ci --fix

## Web gates
web-check: ## pa11y-ci and Lighthouse CI against the pages the site (digest-site) really serves (pre-deploy; FAST=1 skips Lighthouse CI)
	bin/web-check $(if $(FAST),--fast,)

## Deploy
deploy: ## Deploy HEAD's images (built by CI) with seanfloyd-infra's bin/deploy-digest (INFRA_DIR in .env)
	@if [ -f .env ]; then . ./.env; fi; \
	test -n "$$INFRA_DIR" || { echo "INFRA_DIR is unset: set it in .env to the seanfloyd-infra checkout" >&2; exit 2; }; \
	test -x "$$INFRA_DIR/bin/deploy-digest" || { echo "no executable $$INFRA_DIR/bin/deploy-digest" >&2; exit 2; }; \
	exec "$$INFRA_DIR/bin/deploy-digest" "$$(git rev-parse HEAD)"

## Database
db-clone: ## Clone production database locally
	bin/db-clone
usage: ## Token usage breakdown (requires db-clone)
	bin/usage
usage-daily: ## Daily usage totals (requires db-clone)
	bin/usage daily

## Analytics
analytics: ## Run every stored analytics query (usage: make analytics [RUNS=30])
	bin/analytics run --all --runs $(RUNS) --timing
analytics-list: ## List the stored analytics questions
	bin/analytics list
analytics-q: ## Run one analytics query (usage: make analytics-q Q=funnel-per-run [RUNS=30])
ifndef Q
	$(error Q is required. Usage: make analytics-q Q=funnel-per-run. See: make analytics-list)
endif
	bin/analytics run $(Q) --runs $(RUNS)

## Server
ssh: ## SSH to production server
	bin/ssh

## Help
help: ## Show this help
	@awk '/^## /{printf "\n\033[1m%s\033[0m\n", substr($$0,4)} \
		/^[a-zA-Z_-]+:.*?## /{split($$0,a,":.*?## "); printf "  \033[36m%-16s\033[0m %s\n", a[1], a[2]}' \
		$(MAKEFILE_LIST)

## Dev stack
# docker-compose.yml's dev stack: Temporal and the worker, the TypeScript site and resend-fake, over one product
# database (`digest` in digest-pg). COMPOSE picks the project, e.g. COMPOSE="docker compose -p mine".
COMPOSE ?= docker compose
# The eval runner, from evals/'s lock: in the dev image (in-container evals) and on the host (band, fulltext-fork).
PROMPTFOO_IN = /app/evals/node_modules/.bin/promptfoo
PROMPTFOO = $(CURDIR)/evals/node_modules/.bin/promptfoo
DEV_SERVICES = digest-worker python-worker digest-site resend-fake temporal
# What dev-up rebuilds: the services built from the tree, digest-migrate included (up --build would rebuild it
# as a dependency). dev-import leaves resend-fake out: loading a database is no reason to restart the mail.
DEV_BUILD = digest-migrate digest-worker python-worker digest-site resend-fake
PG_NETWORK = $$(docker inspect -f '{{range $$k, $$v := .NetworkSettings.Networks}}{{$$k}}{{end}}' $$($(COMPOSE) ps -q digest-pg))

dev-up: ## Start the dev stack: pipeline on Temporal, site, resend-fake, one product database (keeps its data)
	docker volume create news-digest_claude-sessions >/dev/null  # the worker's Claude Code login, shared by every project; a no-op once it exists
	$(COMPOSE) build $(DEV_BUILD)
	$(COMPOSE) up -d --wait $(DEV_SERVICES)
	$(COMPOSE) exec -T digest-worker node dist/cli/set-current.js  # a versioned worker gets no runs until its build is current
	@$(MAKE) --no-print-directory dev-urls COMPOSE='$(COMPOSE)'

dev-urls: ## Where the dev stack answers (OrbStack domains)
	@p=$$($(COMPOSE) config 2>/dev/null | sed -n 's/^name: //p'); \
	echo "site          http://digest-site.$$p.orb.local:8080  (https://digest-site.$$p.orb.local, as mailed links spell it)"; \
	echo "resend-fake   http://resend-fake.$$p.orb.local:8025  (every email and broadcast; nothing is delivered)"; \
	echo "temporal UI   http://temporal.$$p.orb.local:8233"

dev-down: ## Stop the dev stack; keeps its volumes (the product database, Temporal's history, resend-fake's mail and contacts)
	$(COMPOSE) stop $(DEV_SERVICES) digest-pg

dev-import: ## Replace the dev stack's product database with a copy of the prod clone (make db-clone first), then start the stack; resend-fake is left running
	@$(COMPOSE) up -d --wait digest-pg && \
	$(COMPOSE) exec -T digest-pg psql -q -U postgres -v ON_ERROR_STOP=1 -tAc "SELECT 1 FROM pg_database WHERE datname = 'digest_clone'" | grep -q 1 \
	  || { echo "no digest_clone in the dev stack (make db-clone)"; exit 2; }; \
	$(COMPOSE) stop digest-site digest-worker >/dev/null 2>&1; \
	$(COMPOSE) exec -T digest-pg psql -qtA -U postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'digest_clone'" >/dev/null && \
	$(COMPOSE) exec -T digest-pg psql -q -U postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS digest WITH (FORCE)" -c "CREATE DATABASE digest TEMPLATE digest_clone" && \
	$(MAKE) --no-print-directory dev-up COMPOSE='$(COMPOSE)' DEV_BUILD='$(filter-out resend-fake,$(DEV_BUILD))'

backfill-markdown: ## Fill each stored issue's Markdown from its HTML where the pipeline wrote none (the imported issues; a rerun is a no-op)
	$(COMPOSE) run --rm --no-deps digest-worker node dist/cli/backfill-markdown.js

dev-mail-clear: ## Empty resend-fake: caught mail and the dev audience's contacts, which otherwise survive restarts
	$(COMPOSE) exec -T resend-fake node -e "fetch('http://127.0.0.1:8025/api/reset', { method: 'POST', headers: { 'x-resend-fake-reset': 'yes' } }).then(async (r) => { console.log(await r.text()); process.exit(r.ok ? 0 : 1); }, (e) => { console.error(String(e)); process.exit(1); })"

# The issue is dated the UTC day a run starts, so a new run is today's: DATE defaults to it, and another
# day is refused unless it names the run to resume. ARGS=--force runs today again: a new revision of the
# issue on the site, never a second send.
digest-approve digest-reject digest-retry digest-abort: DATE ?= $(shell date -u +%Y-%m-%d)
digest-retry digest-abort: WORKFLOW ?= digest-$(DATE)

digest-start: ## Start today's (UTC) DigestWorkflow on the dev stack and wait for it (ARGS=--force: run today again, published, never re-sent; DATE=2026-09-18 ARGS="--resume 300"; LIMIT=40: a cheap test run on 40 articles, one per source in turn)
	$(COMPOSE) run --rm --no-deps digest-worker node dist/cli/start.js $(DATE) $(ARGS) $(if $(LIMIT),--limit $(LIMIT))

digest-approve: ## Send a held run now instead of at the hold's end (DATE defaults to today, UTC; a resumed run's is the DATE it was started with)
	$(COMPOSE) exec -T temporal temporal workflow signal --workflow-id digest-$(DATE) --name approve --input '{"decision":"approve"}'

digest-reject: ## Stop a held run: nothing is published or sent (DATE defaults to today, UTC)
	$(COMPOSE) exec -T temporal temporal workflow signal --workflow-id digest-$(DATE) --name approve --input '{"decision":"reject"}'

digest-retry: ## Run a parked run's failed stage again (the [Alert] ... parked mail names WORKFLOW; it defaults to today's, UTC)
	$(COMPOSE) exec -T temporal temporal workflow signal --workflow-id $(WORKFLOW) --name retry --input '{"decision":"retry"}'

digest-abort: ## End a parked run unsent (WORKFLOW as for digest-retry)
	$(COMPOSE) exec -T temporal temporal workflow signal --workflow-id $(WORKFLOW) --name retry --input '{"decision":"abort"}'

digest-schedule: ## Create or update the daily schedule (at DIGEST_RUN_AT) on the dev stack's Temporal
	$(COMPOSE) run --rm --no-deps digest-worker node dist/cli/schedule.js

schema-types: ## Regenerate digest/src/store/schema.gen.ts, the product schema's row types, from the migrations on a fresh database in ci-pg (CI fails while it is stale)
	docker compose run --rm --build -T -v "$(CURDIR)/digest/src/store:/app/digest/src/store" ci-ts sh scripts/schema-types.sh

check-injections: ## Render every stored issue in the dev stack's database and list each date whose site chrome failed to inject (exit 1 on any; read-only)
	$(COMPOSE) run --rm --build --no-deps -e DIGEST_DATABASE_URL="postgres://digest_ro:digest_ro@digest-pg:5432/digest?sslmode=disable" digest-worker npm run --silent check-injections

replay: ## Replay model stages of stored runs via promptfoo, each call on a copy of digest_clone (CONFIG=gate/replay.yaml or /app/data/x.yaml REPS=1 J=8; model calls; make db-clone first)
	@stamp=$$(date -u +%Y%m%dT%H%M%SZ)-$$$$; $(COMPOSE) up -d --wait digest-pg && \
	$(COMPOSE) run --rm --build --no-deps $(EVAL_MOUNTS) -e REPLAY_ADMIN_URL=postgres://postgres:digest@digest-pg:5432/postgres digest-replay \
	  sh -c "$(PROMPTFOO_IN) eval -c $${CONFIG:-gate/replay.yaml} --repeat $${REPS:-1} -j $${J:-8} --no-cache -o /app/data/replay-$$stamp.json; s=\$$?; \
	  node dist/cli/ledger.js --eval replay --config $${CONFIG:-gate/replay.yaml} --sha $(EVAL_SHA) /app/data/replay-$$stamp.json; exit \$$s"

band: $(PROMPTFOO) ## Same-day curation band of the TypeScript workflow via promptfoo, on a copy of the dev stack's database (the run and date are pinned in digest/gate/band.yaml; REPS=3; model calls, ~$2.50/rep)
	@stamp=band_$$(date -u +%Y%m%dT%H%M%SZ | tr 'A-Z' 'a-z'); \
	$(COMPOSE) up -d --wait digest-pg && \
	$(COMPOSE) exec -T digest-pg psql -q -U postgres -v ON_ERROR_STOP=1 -c "ALTER DATABASE digest ALLOW_CONNECTIONS false" \
	  -c "SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'digest'" -c "CREATE DATABASE $$stamp TEMPLATE digest" >/dev/null; made=$$?; \
	$(COMPOSE) exec -T digest-pg psql -q -U postgres -c "ALTER DATABASE digest ALLOW_CONNECTIONS true"; test $$made = 0 && \
	DIGEST_DB_NAME=$$stamp BROADCAST_ENABLED=false $(COMPOSE) up -d --build --wait digest-worker python-worker && \
	$(COMPOSE) exec -T digest-worker node dist/cli/set-current.js && \
	(cd digest && npm run build && BAND_DB=postgres://postgres:digest@127.0.0.1:$${DIGEST_PG_PORT:-5433}/$$stamp TEMPORAL_ADDRESS=127.0.0.1:$${TEMPORAL_PORT:-7233} $(PROMPTFOO) eval -c gate/band.yaml --repeat $${REPS:-3} -j 1 --no-cache -o ../data/$$stamp.json; s=$$?; \
	  node dist/cli/ledger.js --eval band --config gate/band.yaml --sha $(EVAL_SHA) ../data/$$stamp.json; exit $$s); status=$$?; \
	$(COMPOSE) up -d --force-recreate digest-worker >/dev/null; exit $$status  # the worker goes back to the digest database, broadcast on

judges: ## Two judge families on a gate fixture (FIXTURE=day-349, or e.g. day-305/python): REPS=5 on the digest, plus the planted-defect control (PLANTED_REPS=3 on CONTROL_FIXTURE=day-345's planted copy) only for a judge with no passing control for its version in evals/results/controls.jsonl (FORCE_CONTROL=1 runs it anyway); RESUME=1 after a run died (Codex quota) redoes only its errored or missing judgements; PROVIDERS=claude for one family (a diagnostic: the gate needs both); a judge that fails the control fails the run (model calls, ~$5, ~$7 with the control)
	@stamp=$$(date -u +%Y%m%dT%H%M%SZ); fx=$${FIXTURE:-day-349}; cfx=$${CONTROL_FIXTURE:-day-345}; \
	test -f evals/fixtures/gate/$$fx/inputs/selections.json || { echo "no fixture evals/fixtures/gate/$$fx/{digest.html,inputs/}: make fixture RUN=N"; exit 2; }; \
	test -f evals/fixtures/gate/$$cfx/planted/plants.json || { echo "no control evals/fixtures/gate/$$cfx/planted/: fixture.js plant on it"; exit 2; }; \
	run=judges.$$(echo $$fx | tr / -).$$stamp; out=../data/judges-$$(echo $$fx | tr / -)-$$stamp; \
	sed "s#fixtures/gate/day-300/#fixtures/gate/$$fx/#g" digest/gate/judges.yaml > digest/gate/$$run.yaml; \
	sed "s#fixtures/gate/day-300/#fixtures/gate/$$cfx/planted/#g" digest/gate/judges.yaml > digest/gate/$$run.planted.yaml; \
	$(JUDGE_RUN) sh -c "mkdir -p /tmp/codex && cp /run/codex-auth.json /tmp/codex/auth.json && $(CODEX_INSTALL) || exit 2; \
	  RUN=$$run OUT=$$out FX=$$fx CFX=$$cfx REPS=$${REPS:-5} PLANTED_REPS=$${PLANTED_REPS:-3} PROVIDERS='$${PROVIDERS:-}' RESUME='$${RESUME:-}' \
	  FORCE_CONTROL='$${FORCE_CONTROL:-}' EVAL_SHA=$(EVAL_SHA) CODEX_VERSION=$(CODEX_VERSION) sh scripts/judges.sh"; rc=$$?; \
	rm -f digest/gate/$$run.yaml digest/gate/$$run.planted.yaml; exit $$rc

FIXTURE_ARTIFACTS = ^(articles_[0-9]+\.csv|selections\.json|draft_selections\.json|article_fulltext\.json|digest\.html)$$
fixture: ## Export production run RUN=N as the judge fixture evals/fixtures/gate/day-N: its artifacts over bin/ops (read-only), URLs scrubbed from the inputs
	@test -n "$(RUN)" || { echo "usage: make fixture RUN=349"; exit 2; }; raw=data/fixture-raw/$(RUN); mkdir -p $$raw && \
	names=$$(bin/ops artifacts $(RUN) | jq -re '.rows[] | select(.status == "current") | .name' | grep -E '$(FIXTURE_ARTIFACTS)') && \
	for n in $$names; do bin/ops artifact $(RUN) $$n > $$raw/$$n || exit 1; done && bin/ops run $(RUN) > $$raw/run.json && \
	$(COMPOSE) run --rm --build --no-deps -v "$(CURDIR)/evals/fixtures:/app/evals/fixtures" digest-replay \
	  node dist/cli/fixture.js export /app/data/fixture-raw/$(RUN) /app/evals/fixtures/gate/day-$(RUN)

grounding: ## Check each number, date and name a gate fixture's digest shows against that story's own cited articles; prints the unsupported ones as JSON (FIXTURE=day-349 or day-349/planted; advisory, no model calls)
	@$(COMPOSE) run --rm --build --no-deps -v "$(CURDIR)/evals/fixtures:/app/evals/fixtures:ro" digest-replay \
	  node dist/cli/grounding.js /app/evals/fixtures/gate/$${FIXTURE:-day-349}

planted: ## COHERENCE planted-defect band on the new runner via promptfoo, in the worker container (REPS=3; ~$1/rep)
	@stamp=$$(date -u +%Y%m%dT%H%M%SZ); cfg=$${CONFIG:-gate/planted.yaml}; $(EVAL_RUN) sh -c "$(PROMPTFOO_IN) eval -c $$cfg --repeat $${REPS:-3} -j 1 --no-cache -o ../data/planted-$$stamp.json; s=\$$?; \
	  node dist/cli/ledger.js --eval planted --config $$cfg --sha $(EVAL_SHA) ../data/planted-$$stamp.json; exit \$$s"

fulltext-fork: $(PROMPTFOO) ## Fulltext fork: every extractor arm over a saved corpus via promptfoo, on the host (DIR=data/fulltext-fork-<stamp>)
	@test -n "$(DIR)" || { echo "DIR=data/fulltext-fork-<stamp> is required"; exit 2; }
	cd digest && npm run build --silent && FULLTEXT_FORK_DIR="$(CURDIR)/$(DIR)" $(PROMPTFOO) eval -c gate/fulltext.yaml -j 4 --no-cache -o "$(CURDIR)/$(DIR)/results.json"

# Evals that make model calls run in the worker image, as production calls do: the Claude Code binary
# the SDK spawns refuses to run nested inside a Claude Code session, and the image is the pinned one.
# The Codex judge signs in with a copy of the host's Codex login in a writable CODEX_HOME (the login
# is mounted read-only; Codex writes beside it). Without a login the SDK hangs rather than failing.
# PROMPTFOO_EVAL_TIMEOUT_MS bounds each judgement, so a stuck judge fails its test.
# The Codex CLI the judge runs, installed per run at a pinned version with its platform binary named
# explicitly: npx's own resolution sometimes drops that optional dependency (npm/cli#4828), and the
# judge then fails with "Unable to locate Codex CLI binaries". judges.yaml points codex_path_override here. Each make judges writes its configs under a name of its
# own (digest/gate/judges.<fixture>.<stamp>*.yaml) and mounts those, so runs on several fixtures go in parallel.
CODEX_VERSION = 0.169.1
CODEX_INSTALL = arch=\$$(uname -m | sed 's/aarch64/arm64/;s/x86_64/x64/') && npm i --silent --prefix /tmp/cx @openai/codex@$(CODEX_VERSION) @openai/codex-linux-\$$arch@npm:@openai/codex@$(CODEX_VERSION)-linux-\$$arch && test -x /tmp/cx/node_modules/.bin/codex
JUDGE_RUN = $(COMPOSE) run --rm --build --no-deps $(EVAL_MOUNTS) -v "$(CURDIR)/digest/gate/$$run.yaml:/app/digest/gate/$$run.yaml:ro" -v "$(CURDIR)/digest/gate/$$run.planted.yaml:/app/digest/gate/$$run.planted.yaml:ro" -v "$(HOME)/.codex/auth.json:/run/codex-auth.json:ro" -e CODEX_HOME=/tmp/codex -e PROMPTFOO_EVAL_TIMEOUT_MS=1200000 digest-judge
# The eval runner, pinned by evals/package-lock.json (its own lock: its advisories stay out of the deploy's
# scan): installed in the dev image for the in-container evals, and on the host for band and fulltext-fork.
EVAL_RUN = $(COMPOSE) run --rm --build --no-deps $(EVAL_MOUNTS) digest-replay
# What every eval container sees: the fixtures and experiment configs read-only, and the ledger
# (evals/results/ledger.jsonl), which each eval target appends one line to: date, sha, config, verdict, cost.
EVAL_MOUNTS = -v "$(CURDIR)/evals/fixtures:/app/evals/fixtures:ro" -v "$(CURDIR)/evals/experiments:/app/evals/experiments:ro" -v "$(CURDIR)/evals/results:/app/evals/results"
# The commit an eval ran on, marked when digest/ or evals/ had uncommitted changes.
EVAL_SHA = $(shell git rev-parse --short HEAD)$(shell git diff --quiet HEAD -- digest evals || echo +dirty)
$(PROMPTFOO): evals/package-lock.json
	cd evals && npm ci --no-audit --no-fund && touch $(PROMPTFOO)
