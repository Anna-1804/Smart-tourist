.PHONY: lint format test e2e mutation version bench-seed db-analyze load profile

lint:
	npm run lint

format:
	npm run format

test:
	npm run test:all

e2e:
	npm run test:e2e

mutation:
	npm run test:mutation

version:
	@echo "version: v0.1.0"
	@git rev-parse --short HEAD

# --- Лабораторна 5: вимірювання ---
# Приклади: make bench-seed | make db-analyze | make load | make profile
#           make load URL=https://stage.example.com ARGS="--repeats 3"
URL ?=
ARGS ?=
URL_ARG = $(if $(URL),--url $(URL),)

bench-seed:
	npm run bench:seed -- $(ARGS)

db-analyze:
	npm run bench:db -- $(ARGS)

load:
	npm run bench:load -- $(URL_ARG) $(ARGS)

profile:
	npm run bench:profile -- $(ARGS)
