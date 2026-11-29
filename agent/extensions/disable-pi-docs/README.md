# disable-pi-docs

Drops the built-in docs section from the system prompt for the current project.

## Setup

Set the flag in the project settings file:

```json
{ "disablePiDocs": true }
```

Use `.pi/settings.json` in the working directory. The flag applies only when the
project is trusted. A missing, empty, or invalid file, or a false value, keeps
the docs section.

## Behavior

- The docs section is part of the default prompt. Removing it replaces the
  prompt text for the run, so a forced prompt also costs one cache miss.
- A project `.pi/SYSTEM.md` sets its own prompt that has no docs section. The
  extension then does nothing.
- A custom prompt section named `docs` is left alone.
- The flag is read on every run, so an edit applies to the next run without a
  reload.
