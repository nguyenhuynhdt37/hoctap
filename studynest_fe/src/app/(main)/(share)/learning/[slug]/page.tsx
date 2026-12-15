import LearningLoader from "./client";

interface PageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tutor?: string | string[]; lesson_id?: string | string[]; section_id?: string | string[]; source_time?: string | string[]; lesson_type?: string | string[] }>;
}

export default async function LearningDetailPage({ params, searchParams }: PageProps) {
  const [{ slug }, { tutor, lesson_id, section_id, lesson_type, source_time }] = await Promise.all([params, searchParams]);
  const lessonId = typeof lesson_id === "string" ? lesson_id : undefined;
  const sectionId = typeof section_id === "string" ? section_id : undefined;
  const seconds = typeof source_time === "string" ? Number(source_time) : NaN;
  const sourceTime = Number.isFinite(seconds) && seconds >= 0 && seconds <= 1_000_000 ? seconds : undefined;
  return (
    <LearningLoader
      key={`${slug}:${tutor === "1"}:${lessonId ?? ""}:${sectionId ?? ""}:${lesson_type === "quiz"}:${sourceTime ?? ""}`}
      slug={slug}
      openTutor={tutor === "1"}
      lessonId={lessonId}
      sourceTime={sourceTime}
      sectionId={sectionId}
      preferQuiz={lesson_type === "quiz"}
    />
  );
}
