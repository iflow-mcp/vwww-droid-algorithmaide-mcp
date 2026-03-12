# Documentation Map

This repository now separates documentation by audience so users do not need to read reverse-engineering notes
to get started, and maintainers do not need to infer architecture from usage examples.

Chinese overview:

- [`README.zh-CN.md`](README.zh-CN.md): Chinese quick start and project guide

## User Documentation

- [`../README.md`](../README.md): project overview, prerequisites, installation, and a minimal loop
- [`getting-started.md`](getting-started.md): the shortest recommended real-device path for new users
- [`compatibility.md`](compatibility.md): current verified compatibility baseline and fit checks
- [`device-model.md`](device-model.md): verified on-device paths and the state model the tools operate on
- [`tool-contracts.md`](tool-contracts.md): tool inputs, result shapes, and behavioral guarantees
- [`troubleshooting.md`](troubleshooting.md): setup and runtime troubleshooting
- [`../examples/README.md`](../examples/README.md): runnable example calls
- [`skill.md`](skill.md): advanced workflow for combining `algorithmaide-mcp` with `jadx-ai-mcp`

## Maintainer Documentation

- [`architecture.md`](architecture.md): module boundaries, workflow ownership, and extension rules

## Research Notes

- [`52pojie-article.md`](52pojie-article.md): reverse-engineering notes that established the current device model

## Why This Split Exists

- Research notes can be device- and version-specific.
- User docs should focus on stable operating rules.
- Maintainer docs should describe code boundaries and invariants.
