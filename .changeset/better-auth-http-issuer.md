---
'@liasse/core': patch
---

The OAuth server of MCP advertises `PUBLIC_URL` as its issuer exactly as written: an `http` address is no longer rewritten to `https` in its discovery document and in the `iss` of its tokens (better-auth 1.7.20). A server behind a TLS proxy sets `PUBLIC_URL` to its `https` address, or MCP clients see an `http` issuer.
