SHELL := /usr/bin/env bash
.SHELLFLAGS := -euo pipefail -c
.DEFAULT_GOAL := verify

# The web build rewrites internal/webui/dist, which the Go build embeds: never run targets in parallel.
.NOTPARALLEL:

BIN := $(CURDIR)/bin
export PATH := $(BIN):$(PATH)
PKG ?= ./...
FILE ?=
VERSION ?= dev
COMMIT ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)
LDFLAGS := -s -w -X github.com/bdnix/kubelook/internal/version.Version=$(VERSION) -X github.com/bdnix/kubelook/internal/version.Commit=$(COMMIT)

.PHONY: chart-test it-tools it-up it-down it e2e tools fmt lint lint-backend lint-frontend test test-backend test-frontend test-ui test-ui-screens test-ui-update coverage coverage-backend coverage-frontend build build-frontend build-backend image verify clean

# The developer tools: golangci-lint and govulncheck, built from Go source. `make verify` needs nothing else installed.
tools:
	hack/install-tools.sh

# kind, kubectl and Helm: only for the integration environment and the chart tests, never for everyday development.
it-tools:
	hack/install-it-tools.sh

fmt:
	golangci-lint fmt
	cd web && npx prettier --write .

lint-backend:
	golangci-lint run

lint-frontend:
	cd web && npm run lint && npm run format:check && npm run typecheck

lint: lint-backend lint-frontend
	@echo "LINT OK"

test-backend:
	go test -race -count=1 -shuffle=on $(PKG)

test-frontend:
	cd web && npx vitest run $(FILE)

test: test-backend test-frontend

# Browser UI tests (Playwright, Chromium): the built web app with the API answered by the tests.
# Needs a browser: `cd web && npx playwright install --with-deps chromium`, or set
# PLAYWRIGHT_CHROMIUM_EXECUTABLE to an existing Chromium. Not part of `verify` (it needs a browser).
test-ui:
	cd web && npx playwright test

# The UI tests inside the pinned Playwright image, as CI runs them, with the screenshots compared (needs Docker).
test-ui-screens:
	hack/ui-image.sh

# The same, rewriting the screenshot baselines that differ. Review the new images before committing them.
test-ui-update:
	hack/ui-image.sh --update-snapshots

# Coverage reports for Codecov, which holds the gates (codecov.yml). The docs tests (docs/) run with the unit tests.
coverage-backend:
	go test -race -count=1 -shuffle=on -covermode=atomic -coverprofile=coverage.out ./...
	go tool cover -func=coverage.out | tail -1

coverage-frontend:
	cd web && npx vitest run --coverage

coverage: coverage-backend coverage-frontend
	@echo "COVERAGE OK"

build-frontend:
	cd web && npm run build
	@! test -e web/dist/gallery.html || { echo "the production build contains the gallery"; exit 1; }
	@! test -e web/dist/demo.html || { echo "the production build contains the demo"; exit 1; }
	mkdir -p internal/webui/dist
	find internal/webui/dist -mindepth 1 ! -name placeholder.txt -delete
	cp -R web/dist/. internal/webui/dist/

build-backend:
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o $(BIN)/kubelook ./cmd/kubelook

build: build-frontend build-backend
	@echo "BUILD OK"

image:
	@test -f Dockerfile || { echo "no Dockerfile yet (added in Step 0.6)" >&2; exit 1; }
	docker build --build-arg VERSION=$(VERSION) --build-arg COMMIT=$(COMMIT) -t kubelook:$(VERSION) .

verify: lint coverage build
	@echo "VERIFY OK"

# Integration environment: one kind cluster, Vault, a database server, an identity stand-in and Kubelook as two replicas
# (hack/it-up.sh). Needs Docker and a cgroup v2 host. KUBELOOK_IMAGE_ARCHIVE names an image archive to test instead of
# building kubelook:dev.
it-up: it-tools
	hack/it-up.sh

it-down:
	hack/it-down.sh

# The store's and the audit log's tests against the environment's database server, then the integration suite.
it:
	KUBELOOK_TEST_DATABASE_URL="postgres://postgres:postgres@127.0.0.1:15432/postgres?sslmode=disable" \
	  go test -count=1 ./internal/store/... ./internal/audit/...
	go test -tags integration -count=1 -p 1 -timeout 15m -v ./test/integration/...
	@echo "INTEGRATION OK"

e2e:
	cd test/e2e && npm ci && npx playwright test
	@echo "E2E OK"

# Lint, render and assert the Helm chart (Step 8.2); needs no cluster.
chart-test: it-tools
	hack/chart-test.sh

clean:
	rm -rf $(BIN)/kubelook coverage.out web/dist web/coverage
	mkdir -p internal/webui/dist
	find internal/webui/dist -mindepth 1 ! -name placeholder.txt -delete
