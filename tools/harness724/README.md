# Browser Harness 724 — offline development
Run node --test bridge.test.mjs with Node 24. draft(prisma, route) selects one scoped Postiz draft. Caller must supply authorized account mapping. Run rehearsal(':memory:').run(job, fixture) only with synthetic fixtures. Persistent SQLite records job hashes and states. REVIEW requires reconciliation. AWAITING_APPROVAL is a simulated preflight only.
No live transport, account extraction, uploading, scheduling or submit. verifiedAccount is synthetic. Do not enable a live pilot without owner approval. No profile cookies leave Chrome.
Design reference: https://github.com/leaperone/MultiPost-Extension (no code copied).

Run node contract.mjs /path/to/Browser-Harness-724 with Harness dependencies installed. In-memory MCP transport exercises the real server schemas and routing arguments, with a simulated browser. No social account required.

Local operator preview (Node 24.22+, generated Postiz Prisma client, isolated development database only, existing matching integration):

    echo '{"id":"draft-id","org":"org-id","integration":"integration-id","platform":"instagram","profile":"Example","account":"@example"}' | node preview.mjs

Never expose this operator command as a public route. Profile and account are operator input, not identity proof. Only aggregate lengths and a fingerprint are displayed. No database writes. No scheduler registration. Test with fixtures only before pilot.
