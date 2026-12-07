# ==============================================================================
# 供应商微平台开发工作流
#
# 仓库包含两个子项目：
#   - supplier-microplatform-nestjs/  后端（NestJS 12 + Prisma 7）
#   - supplier-microplatform-nextjs/   前端（Next.js 16 + React 19）
#
# 常用命令：
#   make setup    初始化 .env、安装依赖、生成 Prisma Client、迁移并写入种子
#   make dev      同时启动前后端（不会自动迁移数据库；首次请先 make setup）
#   make test     后端单元/E2E 测试 + 前端单次测试
#   make verify   lint + test + build（提交前检查）
#
# 要求：GNU Make、Node.js 24+、pnpm 10+、Docker Compose。
#
# Shell 双模式自适应（SHELL_FLAVOR）：
#   - Windows 默认：优先 PowerShell 7（pwsh）；未安装时回退到
#     Windows PowerShell 5.1（powershell.exe）。
#   - Linux/macOS 默认：优先 bash；未安装时回退到 sh。
# 可用 PWSH_EXE / BASH_EXE 指定 shell 路径，例如：
#   make PWSH_EXE='D:/Tools/pwsh/pwsh.exe' dev
#   make BASH_EXE='/opt/homebrew/bin/bash' dev
# Windows 下想改用 Git Bash，可显式指定 BASH_EXE：
#   make SHELL_FLAVOR=bash BASH_EXE='C:/Program Files/Git/bin/bash.exe' dev
#
# 注意：配方中的输出信息一律使用 ASCII，避免 Windows 控制台代码页导致
# 命令行参数编码错乱；中文仅出现在注释中。
# ==============================================================================

SHELL_FLAVOR ?= auto

ifeq ($(SHELL_FLAVOR),auto)
  ifeq ($(OS),Windows_NT)
    SHELL_FLAVOR := pwsh
  else
    SHELL_FLAVOR := bash
  endif
endif

ifeq ($(SHELL_FLAVOR),pwsh)
  # 优先 pwsh（PowerShell 7+），未安装时回退到 Windows PowerShell 5.1。
  # 只用 make 的 wildcard 探测常见安装位置；自定义路径用 PWSH_EXE 指定。
  PWSH_EXE ?= $(firstword $(wildcard \
    C:/Progra~1/PowerShell/*/pwsh.exe \
    $(LOCALAPPDATA)/Microsoft/WindowsApps/pwsh.exe \
    $(LOCALAPPDATA)/Microsoft/WinGet/Links/pwsh.exe))
  ifeq ($(strip $(PWSH_EXE)),)
    SHELL := powershell.exe
  else
    SHELL := $(strip $(PWSH_EXE))
  endif
  .SHELLFLAGS := -NoProfile -Command
  # PowerShell 删除不存在的路径会报错，先判断再删除。
  RM_RF = if (Test-Path -LiteralPath '$(1)') { Remove-Item -Recurse -Force -LiteralPath '$(1)' }
else ifeq ($(SHELL_FLAVOR),bash)
  # 优先 bash；缺失时回退到 sh。自定义路径用 BASH_EXE 指定。
  BASH_EXE ?= $(firstword $(wildcard /bin/bash /usr/bin/bash /usr/local/bin/bash /opt/homebrew/bin/bash))
  ifeq ($(strip $(BASH_EXE)),)
    SHELL := sh
  else
    SHELL := $(strip $(BASH_EXE))
  endif
  .SHELLFLAGS := -eu -c
  RM_RF = rm -rf -- '$(1)'
else
  $(error SHELL_FLAVOR must be 'auto', 'pwsh' or 'bash')
endif

BACKEND_DIR  ?= supplier-microplatform-nestjs
FRONTEND_DIR ?= supplier-microplatform-nextjs

BACKEND_PORT  ?= 8100
FRONTEND_PORT ?= 3100
APP_URL       ?= http://localhost:$(FRONTEND_PORT)
API_PROXY_TARGET ?= http://localhost:$(BACKEND_PORT)

PNPM_BACKEND  ?= pnpm --dir $(BACKEND_DIR)
PNPM_FRONTEND ?= pnpm --dir $(FRONTEND_DIR)

COMPOSE      ?= docker compose
COMPOSE_FILE ?= dev-containers/docker-compose.yml
JOBS         ?= 2

# 导出给后端与 Next.js；命令行或已有环境变量可覆盖默认值。
export PORT := $(BACKEND_PORT)
export APP_URL
export API_PROXY_TARGET

.DEFAULT_GOAL := help

.PHONY: help setup env install install-backend install-frontend \
        dev dev-backend dev-frontend dev-containers dev-containers-down dev-containers-logs \
        build build-backend build-frontend start start-backend start-frontend \
        test test-backend test-backend-unit test-backend-e2e test-frontend test-frontend-watch \
        lint lint-backend lint-frontend verify check-orphans \
        db-generate db-prepare db-deploy db-migrate db-seed db-studio \
        clean distclean

## ----------------------------------------------------------------------------
## Help
## ----------------------------------------------------------------------------
help:
	@echo 'Supplier Microplatform development commands'
	@echo ''
	@echo 'Setup and install:'
	@echo '  make setup                create .env if missing, install deps, migrate and seed'
	@echo '  make env                  copy .env.example to .env only when .env is missing'
	@echo '  make install              install backend and frontend dependencies'
	@echo '  make install-backend      install backend dependencies'
	@echo '  make install-frontend     install frontend dependencies'
	@echo ''
	@echo 'Develop:'
	@echo '  make dev                  start backend and frontend; no automatic DB migration'
	@echo '  make dev-backend          backend only (http://localhost:$(BACKEND_PORT)/api)'
	@echo '  make dev-frontend         frontend only (http://localhost:$(FRONTEND_PORT))'
	@echo '  make dev-containers       start PostgreSQL and Mailpit, then wait for readiness'
	@echo '  make dev-containers-down  stop development containers, keeping volumes'
	@echo '  make dev-containers-logs  follow development container logs'
	@echo ''
	@echo 'Build and production:'
	@echo '  make build                build backend and frontend'
	@echo '  make build-backend        generate Prisma Client and build backend'
	@echo '  make build-frontend       build frontend'
	@echo '  make start                start production servers (run make build first)'
	@echo '  make start-backend        start backend in production mode'
	@echo '  make start-frontend       start frontend production server'
	@echo ''
	@echo 'Test and check:'
	@echo '  make test                 backend unit + E2E and frontend single-run tests'
	@echo '  make test-backend         prepare DB and run all backend tests'
	@echo '  make test-backend-unit    backend unit tests only (no database required)'
	@echo '  make test-backend-e2e     backend E2E tests only'
	@echo '  make test-frontend        frontend tests in single-run mode'
	@echo '  make test-frontend-watch  frontend tests in watch mode'
	@echo '  make lint                 lint backend and frontend'
	@echo '  make verify               lint + test + build'
	@echo '  make check-orphans        check orphan orders and attachments'
	@echo ''
	@echo 'Database:'
	@echo '  make db-generate          generate Prisma Client'
	@echo '  make db-prepare           generate Client and apply all migrations'
	@echo '  make db-deploy            start containers and run prisma migrate deploy'
	@echo '  make db-migrate           run prisma migrate dev and regenerate Client'
	@echo '  make db-seed              generate Client, migrate and seed base data'
	@echo '  make db-studio            open Prisma Studio'
	@echo ''
	@echo 'Clean:'
	@echo '  make clean                remove dist, .next, coverage and test output'
	@echo '  make distclean            clean and remove both node_modules directories'
	@echo ''
	@echo 'Overridable variables:'
	@echo '  make dev BACKEND_PORT=8101 FRONTEND_PORT=3101'
	@echo '  make start API_PROXY_TARGET=http://127.0.0.1:8101'
	@echo ''
	@echo 'Shell:'
	@echo '  SHELL_FLAVOR=auto|pwsh|bash (default: pwsh on Windows, bash elsewhere)'
	@echo '  PWSH_EXE=/path/to/pwsh or BASH_EXE=/path/to/bash'
	@echo ''
	@echo 'Mailpit: http://localhost:8025. Uploads and DB volumes are never removed.'

## ----------------------------------------------------------------------------
## Setup and install
## ----------------------------------------------------------------------------
env:
ifeq ($(SHELL_FLAVOR),pwsh)
	@if (-not (Test-Path -LiteralPath '$(BACKEND_DIR)/.env')) { Copy-Item -LiteralPath '$(BACKEND_DIR)/.env.example' -Destination '$(BACKEND_DIR)/.env'; Write-Output '==> Created backend .env from .env.example; change secrets outside local development' }
else
	@if [ ! -f "$(BACKEND_DIR)/.env" ]; then \
		cp "$(BACKEND_DIR)/.env.example" "$(BACKEND_DIR)/.env"; \
		echo '==> Created backend .env from .env.example; change secrets outside local development'; \
	fi
endif

install: install-backend install-frontend

install-backend:
	@echo '==> Install backend dependencies'
	$(PNPM_BACKEND) install

install-frontend:
	@echo '==> Install frontend dependencies'
	$(PNPM_FRONTEND) install

setup: env install
	@$(MAKE) --no-print-directory db-seed
	@echo '==> Setup complete; run make dev to start development servers'

## ----------------------------------------------------------------------------
## Development containers and servers
## ----------------------------------------------------------------------------
dev-containers:
	@echo '==> Start PostgreSQL / Mailpit: $(COMPOSE_FILE)'
	$(COMPOSE) -f $(COMPOSE_FILE) up -d --wait

dev-containers-down:
	@echo '==> Stop development containers (volumes retained)'
	$(COMPOSE) -f $(COMPOSE_FILE) down

dev-containers-logs:
	$(COMPOSE) -f $(COMPOSE_FILE) logs -f

dev:
	@echo '==> Start backend :$(BACKEND_PORT) and frontend :$(FRONTEND_PORT) (Ctrl+C to stop)'
	@$(MAKE) --no-print-directory -j$(JOBS) dev-backend dev-frontend

# Do not migrate or seed on every launch. Run make setup once, or make
# db-prepare after pulling new migrations. Nest watch restarts stay in-process.
dev-backend: env dev-containers
	$(PNPM_BACKEND) start:dev

dev-frontend:
	$(PNPM_FRONTEND) dev --port $(FRONTEND_PORT)

## ----------------------------------------------------------------------------
## Build and production start
## ----------------------------------------------------------------------------
build: build-backend build-frontend

build-backend: db-generate
	@echo '==> Build backend'
	$(PNPM_BACKEND) build

build-frontend:
	@echo '==> Build frontend (API proxy target: $(API_PROXY_TARGET))'
	$(PNPM_FRONTEND) build

start:
	@echo '==> Start production servers (run make build first)'
	@$(MAKE) --no-print-directory -j$(JOBS) start-backend start-frontend

start-backend: export NODE_ENV := production
start-backend:
	$(PNPM_BACKEND) start:prod

start-frontend: export NODE_ENV := production
start-frontend:
	$(PNPM_FRONTEND) start --port $(FRONTEND_PORT)

## ----------------------------------------------------------------------------
## Tests and checks
## ----------------------------------------------------------------------------
test: test-backend test-frontend

test-backend:
	@$(MAKE) --no-print-directory db-prepare
	@echo '==> Backend unit + E2E tests'
	$(PNPM_BACKEND) test

test-backend-unit: db-generate
	@echo '==> Backend unit tests'
	$(PNPM_BACKEND) test:unit

test-backend-e2e:
	@$(MAKE) --no-print-directory db-prepare
	@echo '==> Backend E2E tests'
	$(PNPM_BACKEND) test:e2e

test-frontend:
	@echo '==> Frontend tests (single run)'
	$(PNPM_FRONTEND) exec vitest run

test-frontend-watch:
	$(PNPM_FRONTEND) test

lint: lint-backend lint-frontend

lint-backend: db-generate
	@echo '==> Backend lint'
	$(PNPM_BACKEND) lint

lint-frontend:
	@echo '==> Frontend lint'
	$(PNPM_FRONTEND) lint

verify:
	@$(MAKE) --no-print-directory lint
	@$(MAKE) --no-print-directory test
	@$(MAKE) --no-print-directory build
	@echo '==> lint, test and build passed'

check-orphans: db-generate
	@echo '==> Check orphan orders and attachments'
	$(PNPM_BACKEND) exec tsx scripts/check-orphans.ts

## ----------------------------------------------------------------------------
## Database
## ----------------------------------------------------------------------------
db-generate: env
	@echo '==> Generate Prisma Client'
	$(PNPM_BACKEND) db:generate

db-deploy: env dev-containers
	@echo '==> Apply Prisma migrations'
	$(PNPM_BACKEND) db:deploy

db-migrate: env dev-containers
	@echo '==> Run prisma migrate dev'
	$(PNPM_BACKEND) db:migrate
	@echo '==> Regenerate Prisma Client'
	$(PNPM_BACKEND) db:generate

db-seed: db-generate db-deploy
	@echo '==> Seed administrator and base settings'
	$(PNPM_BACKEND) db:seed

db-prepare:
	@$(MAKE) --no-print-directory db-generate
	@$(MAKE) --no-print-directory db-deploy

db-studio: env
	$(PNPM_BACKEND) db:studio

## ----------------------------------------------------------------------------
## Clean
## ----------------------------------------------------------------------------
clean:
	@echo '==> Remove build and test outputs (dependencies, Prisma Client and uploads retained)'
	@$(call RM_RF,$(BACKEND_DIR)/dist)
	@$(call RM_RF,$(BACKEND_DIR)/coverage)
	@$(call RM_RF,$(BACKEND_DIR)/.nyc_output)
	@$(call RM_RF,$(FRONTEND_DIR)/.next)
	@$(call RM_RF,$(FRONTEND_DIR)/coverage)

distclean: clean
	@echo '==> Remove frontend and backend node_modules'
	@$(call RM_RF,$(BACKEND_DIR)/node_modules)
	@$(call RM_RF,$(FRONTEND_DIR)/node_modules)
