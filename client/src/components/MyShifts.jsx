import { formatShift } from '../format';

export default function MyShifts({ shifts, openOfferByShift, now, busyKey, loading, onCancel }) {
  return (
    <section className="card">
      <div className="section-head">
        <h2>My Shifts</h2>
        {loading && <span className="muted">Refreshing...</span>}
      </div>
      {shifts.length === 0 ? (
        <p className="state-msg">You have no shifts assigned.</p>
      ) : (
        <ul className="list">
          {shifts.map((shift) => {
            const openOffer = openOfferByShift.get(shift._id);
            const isPast = new Date(shift.start).getTime() <= now;
            return (
              <li key={shift._id} className="list-item">
                <div>
                  <div className="shift-time">{formatShift(shift)}</div>
                  <div className="meta">
                    {isPast ? (
                      <span className="badge badge-muted">Past shift</span>
                    ) : openOffer ? (
                      <span className="badge badge-open">Open offer</span>
                    ) : (
                      <span className="badge badge-muted">Available</span>
                    )}
                  </div>
                </div>
                {openOffer && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busyKey !== ''}
                    onClick={() => onCancel(openOffer._id)}
                  >
                    {busyKey === `cancel-${openOffer._id}`
                      ? 'Cancelling...'
                      : 'Cancel offer'}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
