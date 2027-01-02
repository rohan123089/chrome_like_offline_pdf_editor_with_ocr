/**
 * Kula's own review module: turns on comments and tracked changes in docx-editor.
 *
 * The free (Apache-2.0) core holds the document logic and leaves a public plug-in slot for a review module
 * (`EditorModule` in `@docx-editor.dev/core/contracts/modules`). This fills it using only the free core's exports.
 * Written from that contract. Nothing here comes from the project's paid packages; keep it that way (see PARTS.md).
 */
import { collectReviewItems, revisionItemsOf } from "@docx-editor.dev/core/store";

export const kulaReview = () => ({
  id: "review",
  review: {
    displayModes: ["all-markup", "simple-markup", "proposed", "original"],
    pane: { opening: "manual" }, // the list of comments and changes is Kula's own panel (js/viewers/wordReview.js)
    collectReviewItems,
    /** Changes that sit wholly inside one paragraph. The core caches the full list, so filtering it is cheap. */
    revisionItemsOfParagraph: (part, paragraphId) => revisionItemsOf(part).filter((item) =>
      item.ranges.length > 0 && item.ranges.every((r) => r.start.paragraphId === paragraphId && r.end.paragraphId === paragraphId)),
  },
});
