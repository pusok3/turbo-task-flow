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
- The existing drag-reorder animation in the template editor remains a main-UI slide/reorder animation and was intentionally kept.

## Destructive confirmations

- `Clear History` and `Delete All Progress` require typing `CONFIRM` in two separate steps before the action runs.
- The action descriptions in Settings state what is removed and what is kept.

## Nested checklist steps

- Task instances store `parentInstanceStepId`, so nesting is recursive rather than limited to a fixed two-level schema.
- The UI supports up to five subtask layers beneath a root checklist item and disables adding deeper layers once the limit is reached.
- Template steps remain flat in this revision; nesting is added dynamically while working a task.

## Task images

- Task instances have their own editable built-in artwork or compressed photo.
- If no task image is supplied (or the user chooses the default image), the task falls back to the built-in `folder` illustration.
