# Separate Bot identity from Project Context

**Status: accepted**

Cumora Bots remain reusable server-owned participants and never absorb project-specific rules into their global identity or memory. Project rules, repository metadata, project Skills and project memory belong to Project Configuration, while one-off requirements belong to Task Context. This keeps a Bot reusable across projects and lets the Server assemble `Bot Context + Project Context + Task Context` for each Task without creating Bot-to-project binding.

Execution Resources are configured in a Server-owned Resource Catalog before use. The user's own Local Resource is the default. Server Resource, VPS Resource and other Local Resources are peer choices for a Task Segment. The selected resource can change without changing Bot identity or Project Configuration.
