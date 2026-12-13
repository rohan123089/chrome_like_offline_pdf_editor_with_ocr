---
id: answer-from-notes
title: Answer a question from my notes
kind: guide
status: approved
source: starter
triggers: [answer, question about, what is, what are, what does, how does, why does, explain, according to my notes, from my notes, in my notes, look up, find out]
tools: [where, find_evidence, md_read, md_search, pdf_read_text]
small_tools: [find_evidence, md_read]
pipeline: [retrieve, answer, check, expand]
max_rounds: 6
---

# Answer a question from my notes

Goal: an answer the user can trust, where every claim points at a passage in their own notes.

## Steps
1. Search first. Run `find_evidence` with the question, then again with the key terms and with synonyms. Use `where` if you do not know which notes cover the topic.
2. Read the passages. Use only what the passages say. Do not fill gaps from memory.
3. Write a short answer. For each claim, cite the note (path and page) and quote the exact words from the passage.
4. Check: every quote must appear word for word in the passage it points at. Fix or drop any that do not.
5. If the notes do not contain the answer, say "Not in your notes" and name what you searched. Do not guess.

## Done when
- The answer is short and directly answers the question.
- Every claim has a citation with an exact quote, or the answer says it is not in the notes.
