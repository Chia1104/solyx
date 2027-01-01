import { BrokerModeChip } from "../modules/account/broker-mode-chip.tsx";
import { MarketSessions } from "../modules/market/market-sessions.tsx";
import { OrderLockToggle } from "../modules/proposals/order-lock.tsx";
import { UpdateAction } from "../modules/updates/update-action.tsx";

import { inWindow } from "./device.ts";

/** The window's bottom row, under every column, for what holds wherever the user is. */
export function StatusBar() {
  return (
    <footer className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 ground sm:px-3">
      <MarketSessions />
      <div className="ml-auto flex items-center gap-2">
        {inWindow ? <UpdateAction /> : null}
        <BrokerModeChip />
        {inWindow ? <OrderLockToggle /> : null}
      </div>
    </footer>
  );
}
