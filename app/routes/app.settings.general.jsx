import { useEffect } from "react";
import { Form, useActionData, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server.js";
import { LIMITS } from "../models/settings.shared.js";
import { getSettings, validateGeneralSettings, saveSettings } from "../models/settings.server.js";
import { syncStorefrontConfig } from "../services/storefront-config.server.js";
import { log } from "../utils/log.server.js";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const settings = await getSettings(session.shop);
  return {
    enabled: settings.enabled,
    boardExpiryDays: settings.boardExpiryDays,
    maxItemsPerBoard: settings.maxItemsPerBoard,
    maxSharesPerDay: settings.maxSharesPerDay,
    excludeTag: settings.excludeTag,
    allowHidePrices: settings.allowHidePrices,
    hidePricesDefault: settings.hidePricesDefault,
    allowGroupLinks: settings.allowGroupLinks,
    wishlistMaxItems: settings.wishlistMaxItems,
    browseLink: settings.browseLink,
    smartSaveEnabled: settings.smartSaveEnabled,
    smartSaveThreshold: settings.smartSaveThreshold,
    newBadgeUntil: settings.newBadgeUntil,
    momentPromptEnabled: settings.momentPromptEnabled,
    wishlistAlertsEnabled: settings.wishlistAlertsEnabled,
    priceDropMinPercent: settings.priceDropMinPercent,
    lowStockThreshold: settings.lowStockThreshold,
    alertCooldownDays: settings.alertCooldownDays,
  };
};

export const action = async ({ request }) => {
  const { session, admin } = await authenticate.admin(request);
  const formData = await request.formData();

  const input = {
    enabled: formData.get("enabled"),
    boardExpiryDays: formData.get("boardExpiryDays"),
    maxItemsPerBoard: formData.get("maxItemsPerBoard"),
    maxSharesPerDay: formData.get("maxSharesPerDay"),
    excludeTag: formData.get("excludeTag"),
    allowHidePrices: formData.get("allowHidePrices"),
    hidePricesDefault: formData.get("hidePricesDefault"),
    allowGroupLinks: formData.get("allowGroupLinks"),
    wishlistMaxItems: formData.get("wishlistMaxItems"),
    browseLink: formData.get("browseLink"),
    smartSaveEnabled: formData.get("smartSaveEnabled"),
    smartSaveThreshold: formData.get("smartSaveThreshold"),
    newBadgeUntil: formData.get("newBadgeUntil"),
    momentPromptEnabled: formData.get("momentPromptEnabled"),
    wishlistAlertsEnabled: formData.get("wishlistAlertsEnabled"),
    priceDropMinPercent: formData.get("priceDropMinPercent"),
    lowStockThreshold: formData.get("lowStockThreshold"),
    alertCooldownDays: formData.get("alertCooldownDays"),
  };

  const { data, errors } = validateGeneralSettings(input);

  if (Object.keys(errors).length > 0) {
    return Response.json({ errors }, { status: 400 });
  }

  // Only write the browse link when it changed (the settings field needs the app deployed once)
  const current = await getSettings(session.shop);
  if (data.browseLink === current.browseLink) delete data.browseLink;

  await saveSettings(session.shop, data);
  log.info("settings.general_saved", { shop: session.shop });

  // Sync storefront config
  const syncResult = await syncStorefrontConfig(admin, session.shop);
  const syncWarning = !syncResult.ok;

  return Response.json({ ok: true, savedAt: Date.now(), syncWarning });
};

export default function GeneralSettings() {
  const settings = useLoaderData();
  const actionData = useActionData();
  const shopify = useAppBridge();
  const errors = actionData?.errors ?? {};
  const hasErrors = Object.keys(errors).length > 0;

  useEffect(() => {
    if (actionData?.ok) {
      shopify.toast.show(
        actionData?.syncWarning
          ? "Settings saved (storefront sync failed)"
          : "Settings saved"
      );
    }
  }, [actionData?.savedAt, actionData?.ok, actionData?.syncWarning, shopify]);

  return (
    <Form method="post" data-save-bar>
      <s-page
        heading="General"
        back-action={JSON.stringify({ url: "/app/settings" })}
      >
        <style>{`
          .pvb-settings-layout { display: grid; grid-template-columns: 280px 1fr; gap: 40px; }
          @media (max-width: 800px) { .pvb-settings-layout { grid-template-columns: 1fr; gap: 16px; } }
          .pvb-settings-help { }
          .pvb-settings-help h3 { font-size: 14px; font-weight: 600; margin: 0 0 8px; color: #202223; }
          .pvb-settings-help p { font-size: 13px; color: #6d7175; line-height: 1.5; margin: 0; }
          .pvb-settings-fields { display: flex; flex-direction: column; gap: 16px; }
        `}</style>

        {hasErrors && (
          <s-banner tone="critical" heading="Settings weren't saved">
            Fix the highlighted fields and save again.
          </s-banner>
        )}

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Storefront Status</h3>
              <p>
                Turn the feature on or off for all shoppers. When off, the Save
                to Board button is hidden.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-switch
                label="Enable TOV Wishlist on the storefront"
                name="enabled"
                checked={settings.enabled || undefined}
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Second Opinion Limits</h3>
              <p>
                Control how long boards stay active, how many pieces each board
                can hold, and how many boards a shopper can share per day.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-number-field
                label="Second Opinion expiry (days after sharing)"
                name="boardExpiryDays"
                min={LIMITS.boardExpiryDays[0]}
                max={LIMITS.boardExpiryDays[1]}
                step={1}
                value={String(settings.boardExpiryDays)}
                error={errors.boardExpiryDays}
              />
              <s-number-field
                label="Max pieces per board"
                name="maxItemsPerBoard"
                min={LIMITS.maxItemsPerBoard[0]}
                max={LIMITS.maxItemsPerBoard[1]}
                step={1}
                value={String(settings.maxItemsPerBoard)}
                error={errors.maxItemsPerBoard}
                help-text="Limit for sharing. Shopper picks which pieces to include."
              />
              <s-number-field
                label="Max shares per shopper per day"
                name="maxSharesPerDay"
                min={LIMITS.maxSharesPerDay[0]}
                max={LIMITS.maxSharesPerDay[1]}
                step={1}
                value={String(settings.maxSharesPerDay)}
                error={errors.maxSharesPerDay}
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Wishlist Limits</h3>
              <p>
                Control how many pieces a shopper can save to their wishlist.
                This is separate from the board limit above.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-number-field
                label="Max saved pieces per shopper"
                name="wishlistMaxItems"
                min={LIMITS.wishlistMaxItems[0]}
                max={LIMITS.wishlistMaxItems[1]}
                step={1}
                value={String(settings.wishlistMaxItems)}
                error={errors.wishlistMaxItems}
                help-text="Total pieces a shopper can save. Guest and logged-in."
              />
              <s-text-field
                label="Browse link"
                name="browseLink"
                value={settings.browseLink}
                error={errors.browseLink}
                help-text="Where Browse Pieces and similar links go. A store path like /collections/all or a full https:// link."
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Smart Save</h3>
              <p>
                Save a piece to the shopper&apos;s wishlist after they view its
                product page a few times. They see a short note with Undo.
                Visit counts stay in the shopper&apos;s browser.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-switch
                label="Save pieces automatically after repeat visits"
                name="smartSaveEnabled"
                checked={settings.smartSaveEnabled || undefined}
              />
              <s-number-field
                label="Visits before saving"
                name="smartSaveThreshold"
                min={LIMITS.smartSaveThreshold[0]}
                max={LIMITS.smartSaveThreshold[1]}
                step={1}
                value={String(settings.smartSaveThreshold)}
                error={errors.smartSaveThreshold}
                help-text="Product page visits by the same shopper, at least 30 minutes apart. Between 2 and 10."
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Second Opinion Launch</h3>
              <p>
                Help shoppers find Second Opinion. A small New badge sits on
                every Second Opinion button until they open the share flow or
                the date passes. After their 2nd or 3rd save, the save note
                offers a Second Opinion once.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-text-field
                label="Show New badge until"
                name="newBadgeUntil"
                value={settings.newBadgeUntil || ""}
                error={errors.newBadgeUntil}
                help-text="Date as YYYY-MM-DD. Leave empty to hide the badge."
              />
              <s-switch
                label="Offer a Second Opinion after the 2nd or 3rd save"
                name="momentPromptEnabled"
                checked={settings.momentPromptEnabled || undefined}
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Wishlist Alerts</h3>
              <p>
                Email shoppers when a piece on their wishlist drops in price,
                comes back in stock or runs low. Alerts go out through Klaviyo
                and need Notifications on. The same shopper gets at most one
                alert per piece in the cooldown period.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-switch
                label="Send wishlist alerts"
                name="wishlistAlertsEnabled"
                checked={settings.wishlistAlertsEnabled || undefined}
              />
              <s-number-field
                label="Smallest price drop (%)"
                name="priceDropMinPercent"
                min={LIMITS.priceDropMinPercent[0]}
                max={LIMITS.priceDropMinPercent[1]}
                step={1}
                value={String(settings.priceDropMinPercent)}
                error={errors.priceDropMinPercent}
                help-text="A price drop smaller than this sends nothing. Between 1 and 90."
              />
              <s-number-field
                label="Low stock at or below"
                name="lowStockThreshold"
                min={LIMITS.lowStockThreshold[0]}
                max={LIMITS.lowStockThreshold[1]}
                step={1}
                value={String(settings.lowStockThreshold)}
                error={errors.lowStockThreshold}
                help-text="Units left when the Low Stock alert goes out. Between 1 and 100."
              />
              <s-number-field
                label="Days between alerts"
                name="alertCooldownDays"
                min={LIMITS.alertCooldownDays[0]}
                max={LIMITS.alertCooldownDays[1]}
                step={1}
                value={String(settings.alertCooldownDays)}
                error={errors.alertCooldownDays}
                help-text="Wait time before the same shopper can get another alert. Between 1 and 90."
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Exclusions</h3>
              <p>
                Products with this tag can&apos;t be saved to a wishlist or shared
                for a Second Opinion. The heart is hidden on their pages and
                cards. Use it for products like protection plans. Pieces saved
                before you added the tag are hidden, not deleted.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-text-field
                label="Exclude tag"
                name="excludeTag"
                value={settings.excludeTag}
                error={errors.excludeTag}
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Prices</h3>
              <p>
                Control whether shoppers can hide prices from voters.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <s-switch
                label="Let shoppers hide prices from voters"
                name="allowHidePrices"
                checked={settings.allowHidePrices || undefined}
              />
              <s-switch
                label="Hide prices by default"
                name="hidePricesDefault"
                checked={settings.hidePricesDefault || undefined}
                help-text="Turn this on for the B2B dealer store so clients never see dealer pricing."
              />
            </div>
          </div>
        </s-section>

        <s-section>
          <div className="pvb-settings-layout">
            <div className="pvb-settings-help">
              <h3>Group Voting</h3>
              <p>
                Let shoppers invite multiple people to vote on the same board.
              </p>
            </div>
            <div className="pvb-settings-fields">
              <p style={{ margin: 0, fontSize: "14px", color: "#202223" }}>
                Up to 5 people per board
              </p>
              <s-switch
                label="Allow group links"
                name="allowGroupLinks"
                checked={settings.allowGroupLinks || undefined}
                help-text="When on, shoppers can create a single link anyone can use to vote once."
              />
            </div>
          </div>
        </s-section>
      </s-page>
    </Form>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
