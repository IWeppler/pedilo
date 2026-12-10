import { formatDateTime } from "@pedilo/web-utils";
import Link from "next/link";
import { Suspense } from "react";

import { PageHeader } from "@/components/page-header";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { adminCall } from "@/lib/api";
import { cn } from "@/lib/utils";

import { CommentControls } from "./comment-controls";

const FILTERS = ["VISIBLE", "HIDDEN", "ALL"] as const;
type Filter = (typeof FILTERS)[number];
const LABEL: Record<Filter, string> = { VISIBLE: "Visibles", HIDDEN: "Ocultos", ALL: "Todos" };
const TYPE_LABEL: Record<string, string> = { MERCHANT: "Calificación de comercio", DELIVERY: "Calificación de reparto" };

// La página queda síncrona: los datos se leen dentro de <Suspense> (cacheComponents).
export default function RatingCommentsPage({ searchParams }: PageProps<"/rating-comments">) {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <RatingComments searchParams={searchParams} />
    </Suspense>
  );
}

async function RatingComments({ searchParams }: { searchParams: PageProps<"/rating-comments">["searchParams"] }) {
  const raw = (await searchParams).visibility;
  const visibility: Filter = FILTERS.includes(raw as Filter) ? (raw as Filter) : "VISIBLE";
  const comments = await adminCall((api) => api.GET("/v1/admin/rating-comments", { params: { query: { visibility } } }));

  return (
    <>
      <PageHeader
        title="Moderación de comentarios"
        description="Ocultá contenido ofensivo o que exponga datos personales. La calificación en estrellas y el promedio se conservan."
      />
      <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 sm:w-fit" aria-label="Visibilidad">
        {FILTERS.map((filter) => (
          <Link key={filter} href={`/rating-comments?visibility=${filter}`} aria-current={filter === visibility ? "page" : undefined}
            className={cn("rounded-md px-3 py-1 text-sm font-medium transition-colors", filter === visibility ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            {LABEL[filter]}
          </Link>
        ))}
      </nav>
      {comments.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">No hay comentarios para mostrar.</p>
      ) : (
        <div className="grid gap-3">
          {comments.map((comment) => (
            <Card key={`${comment.type}:${comment.id}`}>
              <CardContent className="grid gap-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{comment.targetName}</span>
                  <Badge variant="outline">{TYPE_LABEL[comment.type]}</Badge>
                  <Badge variant={comment.hiddenAt ? "destructive" : "secondary"}>{comment.hiddenAt ? "Oculto" : "Visible"}</Badge>
                  <span className="text-muted-foreground">{comment.context} · {"★".repeat(comment.stars)}</span>
                  <span className="ml-auto text-muted-foreground">{formatDateTime(comment.createdAt)}</span>
                </div>
                <blockquote className="border-l-2 pl-3 text-sm">{comment.comment}</blockquote>
                {comment.moderationReason && <p className="text-sm text-muted-foreground">Motivo: {comment.moderationReason}</p>}
                <CommentControls id={comment.id} type={comment.type} hidden={comment.hiddenAt !== null} />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
