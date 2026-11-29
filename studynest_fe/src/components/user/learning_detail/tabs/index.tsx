"use client";

import { InstructorResponse } from "@/types/user/instructor";
import { LearningCourseData, LessonOverview } from "@/types/user/learning";
import { useState } from "react";
import QASection from "../qa";
import LessonTab from "./lesson-tab";
import NotesTab from "./notes-tab";
import OverviewTab from "./overview-tab";
import TabButtons from "./tab-buttons";
import ToolsTab from "./tools-tab";

interface LearningTabsProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  title: string;
  notes: string;
  setNotes: (v: string) => void;
  instructor?: InstructorResponse;
  course?: LearningCourseData | null;
  lessonOverview?: LessonOverview;
  onSeekToTime?: (timeSeconds: number) => void;
  accessToken?: string;
}

export default function LearningTabs(props: LearningTabsProps) {
  const {
    activeTab,
    setActiveTab,
    title,
    notes,
    setNotes,
    instructor,
    course,
    lessonOverview,
    onSeekToTime,
  } = props;

  const [isQAModalOpen, setIsQAModalOpen] = useState(false);

  const handleOpenQA = () => {
    if (lessonOverview?.id) {
      setIsQAModalOpen(true);
    }
  };

  return (
    <div className="space-y-4">
      <TabButtons
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isQAModalOpen={isQAModalOpen}
        onOpenQA={handleOpenQA}
      />

      <div className="rounded-[26px] border border-primary-pastel/60 bg-surface p-5 shadow-2xs sm:p-7">
        {activeTab === "overview" && (
          <OverviewTab title={title} course={course} instructor={instructor} />
        )}

        {activeTab === "notes" && (
          <NotesTab
            notes={notes}
            setNotes={setNotes}
            lessonOverview={lessonOverview}
            onSeekToTime={onSeekToTime}
          />
        )}

        {isQAModalOpen && lessonOverview?.id && (
          <QASection
            lessonId={lessonOverview.id}
            lessonTitle={lessonOverview.title}
            lessonAuthorId={instructor?.id ?? null}
            isModal
            fullScreen
            onClose={() => setIsQAModalOpen(false)}
          />
        )}

        {activeTab === "tools" && <ToolsTab lessonOverview={lessonOverview} />}

        {activeTab === "lesson" && (
          <LessonTab lessonOverview={lessonOverview} />
        )}
      </div>
    </div>
  );
}
