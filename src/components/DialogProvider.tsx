import { createContext, PropsWithChildren, useCallback, useContext, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { BottomSheet, Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';

export type DialogOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  hideCancel?: boolean;
};

type DialogContextValue = {
  showDialog: (options: DialogOptions) => Promise<boolean>;
};

const DialogContext = createContext<DialogContextValue | null>(null);

/**
 * App-wide replacement for native alerts. Every confirmation and information
 * dialog uses the same BottomSheet animation: the backdrop fades while the main
 * panel slides up/down.
 */
export function DialogProvider({ children }: PropsWithChildren) {
  const { colors, spacing, typography } = useTheme();
  const [dialog, setDialog] = useState<DialogOptions | null>(null);
  const [visible, setVisible] = useState(false);
  const resolver = useRef<((confirmed: boolean) => void) | null>(null);

  const showDialog = useCallback((options: DialogOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      if (resolver.current) {
        resolver.current(false);
        resolver.current = null;
      }
      resolver.current = resolve;
      setDialog(options);
      setVisible(true);
    });
  }, []);

  const finish = useCallback((confirmed: boolean) => {
    const resolve = resolver.current;
    resolver.current = null;
    setVisible(false);
    resolve?.(confirmed);
  }, []);

  const destructive = Boolean(dialog?.destructive);

  return (
    <DialogContext.Provider value={{ showDialog }}>
      {children}
      <BottomSheet
        visible={visible}
        onClose={() => finish(false)}
        title={dialog?.title ?? ''}
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {!dialog?.hideCancel ? (
              <Button
                label={dialog?.cancelLabel ?? 'Cancel'}
                variant="secondary"
                onPress={() => finish(false)}
                style={{ flex: 1 }}
              />
            ) : null}
            <Button
              label={dialog?.confirmLabel ?? 'OK'}
              variant={destructive ? 'danger' : 'primary'}
              onPress={() => finish(true)}
              style={{ flex: dialog?.hideCancel ? 1 : 1.3 }}
            />
          </View>
        }>
        <Text style={[typography.body, { color: colors.text, marginBottom: spacing.sm }]}>
          {dialog?.message ?? ''}
        </Text>
      </BottomSheet>
    </DialogContext.Provider>
  );
}

export function useDialog(): DialogContextValue {
  const context = useContext(DialogContext);
  if (!context) throw new Error('useDialog must be used inside DialogProvider.');
  return context;
}
