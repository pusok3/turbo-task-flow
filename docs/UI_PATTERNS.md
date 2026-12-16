# UI patterns

## Popup and modal animation

This is a project-wide rule and should be carried into other projects:

- Animate the **backdrop/background** with a fade in and out.
- Keep the **main panel/content** sliding up and down.
- Do not slide the backdrop with the panel.

Implementation in Turbo Task Flow:

- `src/components/ui.tsx` → `BottomSheet` uses a transparent native `Modal` with `animationType="none"`. An `Animated.View` fades the overlay opacity from 0 to 1 while the sheet translates from below the screen to its resting position. Closing reverses both, keeping the modal mounted until the fade/slide finishes.
- `src/components/ImagePreviewModal.tsx` uses the same approach: the black backdrop fades while the header/image/footer content fades slightly and slides into place.
- Native `Alert` dialogs were replaced by `DialogProvider` (`src/components/DialogProvider.tsx`), which renders every confirmation/information dialog through `BottomSheet`. Do not use `Alert.alert` for new UI; call `useDialog().showDialog(...)` and await the boolean result.
- `DoubleConfirmSheet` uses `BottomSheet` for two-step destructive confirmations (type `CONFIRM` twice).
- Template editor drag-reorder is a main-UI interaction; it shifts sibling blocks while the drag handle moves the selected row and its subtree. See **Live drag reorder** below.

## Headers and brand

- Main tab headers use the owner-supplied horizontal logo component in `src/components/TurboLogo.tsx`; the source brand kit lives in `assets/branding/` and the Expo assets are synced into `assets/images/`.
- Task detail uses the compact `ScreenHeader` variant. Its sticky header contains only the title and the progress strip; secondary state lives inline next to the count rather than in a second helper row.
- Artwork/tiles are unchanged; the brand kit supplies the logo, launcher, adaptive and splash icons.

## Destructive confirmations

- `Clear History` and `Delete All Progress` require typing `CONFIRM` in two separate steps before the action runs.
- The action descriptions in Settings state what is removed and what is kept.

## Nested checklist steps

- Template steps store `parentStepId` and task-instance steps store `parentInstanceStepId`, so nesting is recursive rather than limited to a fixed two-level schema.
- The UI supports up to five subtask layers beneath a root checklist item and disables adding deeper layers once the limit is reached.
- Template subtasks are snapshotted into new tasks; a task can still add temporary subtasks of its own.
- In task checklists, collapsing a parent step hides its entire subtask branch. The CHECKLIST progress count still includes hidden steps.

## Live drag reorder

- Template editor rows are grouped by sibling block. The drag handle moves the selected row together with its subtask block; sibling blocks shift immediately as the drag crosses their centers.
- Dropping commits the new sibling order; release is not required for the visual reorder preview to react.
- Menu/accessibility Move Step Up/Down actions apply the same immediate reorder.

## Leaving Settings

- Settings is entered from tab headers. Both its header back action and Android hardware back dismiss to the root **Tasks** tab.
- Hardware-back handling is registered through `useFocusEffect`, so it only applies while Settings itself is the focused screen. Open sheets, dialogs and deeper Settings routes keep their own back behavior.

## Task images

- Task instances have their own editable built-in artwork or compressed photo.
- If no task image is supplied (or the user chooses the default image), the task falls back to the built-in `folder` illustration.
