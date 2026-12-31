'use client'
// Render de markdown compartido por las burbujas del chat IA (informes de
// F3 y respuestas de pregunta libre de F6). Extraído de ia.tsx para que
// ia-pregunta.tsx lo reutilice sin ciclos de importación.
import ReactMarkdown from 'react-markdown'

export function InformeMarkdown({ contenido }: { contenido: string }) {
  return (
    <div className="text-sm leading-relaxed prose-sm max-w-none break-words">
      <ReactMarkdown
        components={{
          h2: (p) => <p className="font-bold text-[15px] mt-3 mb-1 first:mt-0" {...p} />,
          h3: (p) => <p className="font-semibold mt-2 mb-1" {...p} />,
          p: (p) => <p className="mb-2 last:mb-0" {...p} />,
          ul: (p) => <ul className="list-disc pl-5 mb-2 space-y-0.5" {...p} />,
          ol: (p) => <ol className="list-decimal pl-5 mb-2 space-y-0.5" {...p} />,
          li: (p) => <li className="marker:text-muted-foreground" {...p} />,
          strong: (p) => <strong className="font-semibold" {...p} />,
          table: (p) => (
            <div className="overflow-x-auto mb-2">
              <table className="w-full text-xs border-collapse" {...p} />
            </div>
          ),
          th: (p) => <th className="border border-border bg-muted/60 px-2 py-1 text-left font-semibold" {...p} />,
          td: (p) => <td className="border border-border px-2 py-1" {...p} />,
          hr: () => <hr className="my-2 border-border" />,
        }}
      >
        {contenido}
      </ReactMarkdown>
    </div>
  )
}
