"use client";

// Markdown + LaTeX renderer shared by chat bubbles and the practice page.
// remark-math finds $...$ and $$...$$; rehype-katex draws them.

import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

// Some models write formulas as \( ... \) and \[ ... \] instead of $...$ and $$...$$.
// Convert them so every model's answers render the same way.
function normalizeMath(text: string): string {
  return text
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, m) => `$$${m}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, m) => `$${m}$`);
}

export default function Markdown({ children }: { children: string }) {
  return (
    <div className="guru-md">
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
        {normalizeMath(children)}
      </ReactMarkdown>
    </div>
  );
}
