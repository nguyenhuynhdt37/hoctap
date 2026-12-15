# Chatbot simplification implementation

Spec: docs/architecture/chatbot-simplification-approval.md, approved items 1–10.
Keep realtime voice and personal memory (items 11–12 were not selected).

## Global constraints
- Preserve account/lesson authorization, ownership, sources, chat history, voice, dictation, attachments, memory and GitHub sign-in.
- Remove general browser/write/GitHub-repo/API/SQL capabilities from every assistant channel. Website controls remain usable manually.
- No production or developer database destructive operations. Original checkout's Docker migration changes remain untouched.
- Use Cloudy Blue and PulsoIcon for frontend changes.
- Commit each completed task in the isolated branch. Do not merge/push/deploy without approval.

### Task 1: Restrict assistant capabilities and retire obsolete integrations
Interfaces: tools.available/REGISTRY, memory/voice callers, agent API.
1. Add behavior tests proving forbidden browser, writes, repo and arbitrary API/SQL tools cannot be granted, while lesson read/memory are available only in authorized contexts. Watch failures.
2. Replace generated account SQL with fixed owner-filtered progress/course data. Remove retired registrations/implementations and assistant GitHub endpoints/UI, preserving GitHub authentication helpers still used by login.
3. Retire old SQL API body behind its existing authenticated 410 response; delete uncalled legacy UI.
4. Run policy/security/memory/voice tests; update obsolete tests to match approved removed behavior.
Verification: targeted pytest suite plus compileall; no live provider needed.
Commit: feat(chat): restrict assistant to learning questions and owned data

### Task 2: Direct question answering, real streaming and effective bounds
Interfaces: AgentService run lifecycle, context/sources, LLM streaming, memory/voice.
1. Add tests for streamed text before completion, single model call on ordinary text, lesson retrieval only when relevant, denied account access and stop/error behavior.
2. Replace planning loop for text with bounded direct Q&A, server-selected read data and image support. Retain consent-based personal memory selection without blocking response and preserve voice delegation.
3. Minimize context, reuse authorized per-turn retrieval, enforce run/model/data-read budgets, avoid retrying broken routes. Keep authoritative storage/citations.
Verification: pytest runtime/LLM/tutor/vision/memory tests; scratch DB integration if available.
Commit: perf(chat): stream bounded answers with focused learning context

### Task 3: Simplify shared chat interface and source navigation
Interfaces: shared conversation state, context session, voice provider, attachments/dictation, source events.
1. Add behavioral tests for shared draft/thread state, queued input staying a draft, source timestamp validation and lesson navigation.
2. Remove X-Ray, command/mode/plan/tool UI and automatic send queue. Keep simple status/draft/stop/retry, mic/image and voice/memory settings.
3. Share conversation state across surfaces, hide floating panel on chat page, make scope explicit, use one name and responsive viewport.
4. Remove browser workspace/overlay wiring and unneeded listeners; retain narrow callbacks used by explicit source navigation and voice read context.
Verification: frontend tests/typecheck/build and backend relevant tests.
Commit: refactor(chat): simplify shared composer and learning sources

### Task 4: Regression verification and documentation
Interfaces: approved scope and all modified callers.
1. Run repository backend pytest suite, frontend typecheck/build and relevant frontend behavioral tests; record baseline/environment skips separately.
2. Exercise bounded live model smoke and scratch/local browser flows where authentication permits. Compare measured timing with pre-change probe, without inventing guarantees.
3. Update architecture/verification docs and approval status; check removed capabilities have no live registrations or product controls.
4. Request one fresh whole-branch review; fix important findings with regression tests, then re-run affected/full checks.
Commit: docs(chat): record simplified behavior and verification

## Review focus
- Text, images and voice cannot reach removed action tools through alternate paths.
- Account/lesson cross-owner access, thread switching and source timestamps.
- SSE cancellation and partial upstream failures cannot store a success or duplicate message.
- Memory and voice survive removal of repo/browser/code-write capabilities.
- Existing unrelated Docker migration remains untouched; no secret material committed.
