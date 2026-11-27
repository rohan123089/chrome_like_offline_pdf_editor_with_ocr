---
type: note
tags: [type/note, sandbox, heading-nav]
status: active
---

# Heading nav sandbox

Use this note to try **Next / Previous heading**. Packaged Kula on your laptop is separate — this sandbox is a second Electron window from source.

**Try:** Ctrl+K → “Next heading” / “Previous heading”, or **Ctrl+Alt+↓** / **Ctrl+Alt+↑**. Outline (left) works in Reading mode. Try Live/Word/Source too (Ctrl+E).

Intro under the title — caret starts here so “next” should jump to Alpha.

## Alpha — receptors

Body under Alpha. From here, next → Beta; prev → the H1 above.

### Alpha nested (h3)

Nested under Alpha. Prev should land on Alpha; next on Beta.

## Beta — pathways

Middle section. Next → Gamma; prev → Alpha nested or Alpha depending on caret.

```md
# Fake heading inside fence
## Also ignored
```

The fenced lines above must not count as headings.

## Gamma — last section

Last real heading. Next should say you’re at the end; prev → Beta.

Trailing prose after Gamma for scrolling room.

- bullet one
- bullet two

More lines so Reading mode can scroll past headings.

Lorem for scroll: acetylcholine, muscarinic, nicotinic, ganglia, neuromuscular junction.

End of sandbox note.
