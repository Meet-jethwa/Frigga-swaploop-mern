import { formatShift } from '../format';

export default function CreateOffer({ myShifts, otherShifts, selectedShiftId, onSelect, wantedIds, onToggle, busyKey, onSubmit }) {
  const busy = busyKey === 'create-offer';
  return (
    <section className="card">
      <h2>Create Offer</h2>
      {myShifts.length === 0 ? (
        <p className="state-msg">
          No future unoffered shifts available. Cancel an open offer to re-list a shift.
        </p>
      ) : otherShifts.length === 0 ? (
        <p className="state-msg">No other employees have future shifts to swap for.</p>
      ) : (
        <form onSubmit={onSubmit} className="form">
          <label className="field">
            <span>Shift to offer</span>
            <select
              value={selectedShiftId}
              onChange={(e) => onSelect(e.target.value)}
              required
            >
              {myShifts.map((shift) => (
                <option key={shift._id} value={shift._id}>
                  {formatShift(shift)}
                </option>
              ))}
            </select>
          </label>

          <fieldset className="fieldset">
            <legend>Shifts I want in return</legend>
            <div className="checkbox-list">
              {otherShifts.map((shift) => (
                <label key={shift._id} className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={wantedIds.includes(shift._id)}
                    onChange={() => onToggle(shift._id)}
                  />
                  <span>
                    <strong>{shift.owner?.name}</strong> — {formatShift(shift)}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={busyKey !== '' || !selectedShiftId || wantedIds.length === 0}
          >
            {busy ? 'Creating...' : 'Create offer'}
          </button>
        </form>
      )}
    </section>
  );
}
