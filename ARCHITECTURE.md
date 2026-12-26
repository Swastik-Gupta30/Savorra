# Architecture

One Express app and one PostgreSQL database hold the commerce API, the MCP server and the Genie agent, with the web app on the same origin. Every safety rule lives in the commerce core, so it applies to Genie and to any other assistant alike.

- [Overview, with diagrams](README.md#architecture): the parts, how an order is placed, how Genie handles a message
- [The full architecture document](docs/ARCHITECTURE.md): components, key flows, deployment, alternatives and decision records
- Details: [database](docs/DATABASE_DESIGN.md) · [REST API](docs/API_SPECIFICATION.md) · [MCP server](docs/MCP_DESIGN.md) · [agent](docs/AGENT_DESIGN.md) · [security](docs/SECURITY_MODEL.md)
