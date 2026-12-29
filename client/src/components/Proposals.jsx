import { formatShift } from '../format';

export default function Proposals({ proposals, userId, now, busyKey, onAction }) {
  return (
    <section className="card card-wide">
      <h2>My Proposals</h2>
      {proposals.length === 0 ? (
        <p className="state-msg">
          No swap proposals yet. Create an offer to search for 2-way or 3-way loops.
        </p>
      ) : (
        <ul className="proposal-list">
          {proposals.map((proposal) => {
            const acceptedIds = new Set(proposal.acceptedBy.map((u) => u._id));
            const acceptedNames = proposal.acceptedBy.map((u) => u.name);
            const alreadyAccepted = acceptedIds.has(userId);
            const totalParticipants = proposal.legs.length;
            const acceptBusy = busyKey === `accept-${proposal._id}`;
            const rejectBusy = busyKey === `reject-${proposal._id}`;
            const missingShift = proposal.legs.some((leg) => !leg.shift);
            const expired = proposal.legs.some(
              (leg) => leg.shift && new Date(leg.shift.start).getTime() <= now
            );
            const unavailable = missingShift || expired;

            return (
              <li key={proposal._id} className="proposal">
                <div className="proposal-head">
                  <div className="proposal-tags">
                    <span className="badge badge-muted">{totalParticipants}-way swap</span>
                    <span className={`badge badge-${proposal.status}`}>
                      {proposal.status}
                    </span>
                  </div>
                  <span className="muted">
                    Accepted ({acceptedNames.length}/{totalParticipants}):{' '}
                    {acceptedNames.length > 0 ? acceptedNames.join(', ') : 'nobody yet'}
                  </span>
                </div>

                <ul className="legs">
                  {proposal.legs.map((leg) => (
                    <li key={`${leg.shift?._id || leg.offer}-${leg.to?._id}`}>
                      <strong>{leg.from?.name}</strong> gives{' '}
                      {leg.shift ? formatShift(leg.shift) : 'shift'} →{' '}
                      <strong>{leg.to?.name}</strong>
                    </li>
                  ))}
                </ul>

                {proposal.status === 'pending' && unavailable && (
                  <p className="muted">
                    {missingShift
                      ? 'A shift in this swap is no longer available.'
                      : 'A shift in this swap has already started.'}
                  </p>
                )}

                {proposal.status === 'pending' && (
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={unavailable || alreadyAccepted || busyKey !== ''}
                      onClick={() => onAction(proposal._id, 'accept')}
                    >
                      {alreadyAccepted
                        ? 'Accepted'
                        : acceptBusy
                          ? 'Accepting...'
                          : 'Accept'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busyKey !== ''}
                      onClick={() => onAction(proposal._id, 'reject')}
                    >
                      {rejectBusy ? 'Rejecting...' : 'Reject'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
