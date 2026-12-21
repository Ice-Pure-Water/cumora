# Separate Bot identity from Project Context

**Status: accepted**

Cumora Bots remain reusable server-owned participants and never absorb project-specific rules into their global identity or memory. Project rules, repository metadata, project Skills and project memory belong to Project Configuration, while one-off requirements belong to Task Context. This keeps a Bot reusable across projects and lets the Server assemble `Bot Context + Project Context + Task Context` for each Task without creating Bot-to-project binding.

The execution resource remains a separate runtime choice. Server and local/VPS resources are peer Execution Resources selected per Task Segment, so resource loss or switching does not alter Bot identity or Project Configuration.
