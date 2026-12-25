# Server guards: planning measurements (2026-12-25)

Hook code read from branch refactor/hook-dead-chain at 8a7fb7f, server code from origin/main cbc7be7.

1. Calls logged in activity.log and activity.log.1 of the KG projects of this machine (15 projects, 2026-03-22 to 2026-12-24; logs rotate, so this is a lower bound):
   knowledge_store 1229, knowledge_list 844, knowledge_evolve 333, knowledge_validate 32, knowledge_promote 0.
   Method: grep -oE '"tool":"mcp__knowledge-graph__knowledge_(store|evolve|promote|validate|list)"' per project, then add up.
2. One run of kg-tool-guard.sh on a correct knowledge_validate: 0.16 s wall (10 runs, 1.609 s, machine under load).
3. The follow-up hook kg-tool-failure.sh on a guard's refusal sent back by the server (kg-tool-failure.sh in this folder is a copy):
   input: {tool_name:"mcp__knowledge-graph__knowledge_store", error:"{\"ok\":false,\"error\":{\"code\":\"internal\",\"message\":\"BLOCKED: Call knowledge_list first to check existing domains before storing.\"}}"}
   output additionalContext: "[KG Recovery] Database may be locked by another process. Try: kg stop, then kg serve | Error: ..."
   Cause: the script greps the error for 'lock|locked|busy|database' without case; "BLOCKED" holds "lock".
