import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { api } from "../../shared/api/client";
import type { Complaint, SessionEmployee } from "../../shared/api/types";
import { useI18n } from "../../shared/i18n/I18n";

const VISIBLE_LIMIT = 5;

export function NotesPanel({
  complaint,
  session,
}: {
  complaint: Complaint;
  session?: SessionEmployee;
}) {
  const { tText } = useI18n();
  const [busyNote, setBusyNote] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const queryClient = useQueryClient();
  const retryScope = session?.permissions?.["notifications.retry"];
  const canRetry = Boolean(
    retryScope &&
    (retryScope.directorate_ids === null ||
      retryScope.directorate_ids.includes(complaint.directorate_id)),
  );

  const notes = complaint.notes ?? [];
  const visibleNotes = showAll ? notes : notes.slice(0, VISIBLE_LIMIT);

  async function retry(noteId: number) {
    setBusyNote(noteId);
    setMessage("");
    try {
      const result = await api<{ notification_status: string; notification_error?: string | null }>(
        `/complaints/${complaint.id}/notes/${noteId}/retry`,
        { method: "POST", body: {} },
      );
      setMessage(`Notification: ${result.notification_status}`);
      await queryClient.invalidateQueries({
        queryKey: ["employee-complaint", String(complaint.id)],
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Notification retry failed.");
    } finally {
      setBusyNote(null);
    }
  }

  return (
    <section className="panel" aria-labelledby="staff-notes-title">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 id="staff-notes-title" style={{ margin: 0 }}>
          {tText("ملاحظات وإشعارات المواطن")}{" "}
          {notes.length > 0 && (
            <span className="muted" style={{ fontWeight: 400 }}>
              ({notes.length})
            </span>
          )}
        </h3>
        <button
          type="button"
          className="btn secondary"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
        >
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {open ? tText("طي") : tText("عرض")}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}>
          {notes.length === 0 && <div className="empty">{tText("لا توجد ملاحظات مسجلة.")}</div>}

          {visibleNotes.map((note) => (
            <article className="status info" key={note.id} style={{ margin: 0 }}>
              <p>{note.note}</p>
              <div className="row">
                <span className="badge">{note.audience}</span>
                {note.author_name && <span className="muted">{note.author_name}</span>}
                {note.notification_status && (
                  <span className="badge">{note.notification_status}</span>
                )}
              </div>
              {note.notification_error && <p className="muted">{note.notification_error}</p>}
              {canRetry && note.notification_status && note.notification_status !== "sent" && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busyNote !== null}
                  onClick={() => void retry(note.id)}
                >
                  {busyNote === note.id ? tText("جارٍ الإرسال…") : tText("إعادة محاولة الإشعار")}
                </button>
              )}
            </article>
          ))}

          {notes.length > VISIBLE_LIMIT && (
            <button
              type="button"
              className="btn secondary"
              style={{ alignSelf: "flex-start" }}
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? tText("عرض أقل") : `${tText("عرض الكل")} (${notes.length})`}
            </button>
          )}

          {message && (
            <div className="status info" role="status" style={{ margin: 0 }}>
              {message}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
