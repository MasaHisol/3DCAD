# Visual regression baselines (R6 UI kit)

`scripts/e2e-visual.mjs` screenshots the migrated panels and dialogs (BOM, hidden items,
saved views, section, measure, settings, recovery) in the light and dark theme and compares
them with the PNGs in this folder (a pixel counts as different above 32/255 on any channel;
the check fails above `VISUAL_TOLERANCE`, default 0.5 % of the pixels).

    npm run build && npm run e2e:visual            # compare
    npm run build && npm run e2e:visual:update     # rewrite all baselines (UPDATE_VISUAL=1)

A failing comparison writes `<name>-<theme>.actual.png` next to the baseline (not committed).
A missing baseline is created on the first run. Baselines depend on the fonts and the
renderer of the machine: after an intended UI change, or when CI renders differently,
regenerate them with the update command and review the images before committing.
