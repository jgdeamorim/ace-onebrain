import { cleanFullResponse } from "@/ipc/utils/cleanFullResponse";
import { describe, it, expect } from "vitest";

describe("cleanFullResponse", () => {
  it("should replace < characters in dyad-write attributes", () => {
    const input = `<brain-write path="src/file.tsx" description="Testing <a> tags.">content</brain-write>`;
    const expected = `<brain-write path="src/file.tsx" description="Testing ＜a＞ tags.">content</brain-write>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should replace < characters in multiple attributes", () => {
    const input = `<brain-write path="src/<component>.tsx" description="Testing <div> tags.">content</brain-write>`;
    const expected = `<brain-write path="src/＜component＞.tsx" description="Testing ＜div＞ tags.">content</brain-write>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should handle multiple nested HTML tags in a single attribute", () => {
    const input = `<brain-write path="src/file.tsx" description="Testing <div> and <span> and <a> tags.">content</brain-write>`;
    const expected = `<brain-write path="src/file.tsx" description="Testing ＜div＞ and ＜span＞ and ＜a＞ tags.">content</brain-write>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should handle complex example with mixed content", () => {
    const input = `
      BEFORE TAG
  <brain-write path="src/pages/locations/neighborhoods/louisville/Highlands.tsx" description="Updating Highlands neighborhood page to use <a> tags.">
import React from 'react';
</brain-write>
AFTER TAG
    `;

    const expected = `
      BEFORE TAG
  <brain-write path="src/pages/locations/neighborhoods/louisville/Highlands.tsx" description="Updating Highlands neighborhood page to use ＜a＞ tags.">
import React from 'react';
</brain-write>
AFTER TAG
    `;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should handle other dyad tag types", () => {
    const input = `<brain-rename from="src/<old>.tsx" to="src/<new>.tsx"></brain-rename>`;
    const expected = `<brain-rename from="src/＜old＞.tsx" to="src/＜new＞.tsx"></brain-rename>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should handle dyad-delete tags", () => {
    const input = `<brain-delete path="src/<component>.tsx"></brain-delete>`;
    const expected = `<brain-delete path="src/＜component＞.tsx"></brain-delete>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should not affect content outside dyad tags", () => {
    const input = `Some text with <regular> HTML tags. <brain-write path="test.tsx" description="With <nested> tags.">content</brain-write> More <html> here.`;
    const expected = `Some text with <regular> HTML tags. <brain-write path="test.tsx" description="With ＜nested＞ tags.">content</brain-write> More <html> here.`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should handle empty attributes", () => {
    const input = `<brain-write path="src/file.tsx">content</brain-write>`;
    const expected = `<brain-write path="src/file.tsx">content</brain-write>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });

  it("should handle attributes without < characters", () => {
    const input = `<brain-write path="src/file.tsx" description="Normal description">content</brain-write>`;
    const expected = `<brain-write path="src/file.tsx" description="Normal description">content</brain-write>`;

    const result = cleanFullResponse(input);
    expect(result).toBe(expected);
  });
});
