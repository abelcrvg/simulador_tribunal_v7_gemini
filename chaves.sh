#!/usr/bin/env bash
# Grava as keys das IAs no .env deste aparelho.
cd "$(dirname "$0")" && exec node scripts/setup-ai-keys.mjs
