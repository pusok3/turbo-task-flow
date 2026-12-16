import { Tabs } from 'expo-router';
import { History, Layers3, ListChecks, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';

export default function TabsLayout() {
  const { colors, fonts } = useTheme();
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, 8);
  const height = 60 + bottom;

  const icon = (Icon: LucideIcon) =>
    function TabIcon({
      focused,
      size,
    }: {
      focused: boolean;
      size: number;
    }) {
      const color = focused ? colors.accent : colors.textSubtle;
      return (
        <View style={styles.iconWrap}>
          <Icon size={size - 2} color={color} strokeWidth={focused ? 2.3 : 1.8} />
          <View
            style={{
              width: focused ? 16 : 0,
              height: 3,
              borderRadius: 2,
              backgroundColor: colors.accent,
              marginTop: 2,
            }}
          />
        </View>
      );
    };

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textSubtle,
        tabBarStyle: {
          height,
          paddingTop: 7,
          paddingBottom: bottom,
          backgroundColor: colors.background,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          elevation: 0,
        },
        tabBarLabelStyle: {
          fontFamily: fonts.body,
          fontSize: 11,
          lineHeight: 14,
          fontWeight: '800',
          letterSpacing: 0.2,
          marginTop: 1,
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        sceneStyle: { backgroundColor: colors.background },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Tasks',
          tabBarIcon: icon(ListChecks),
          tabBarAccessibilityLabel: 'Tasks',
        }}
      />
      <Tabs.Screen
        name="templates"
        options={{
          title: 'Templates',
          tabBarIcon: icon(Layers3),
          tabBarAccessibilityLabel: 'Templates',
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'History',
          tabBarIcon: icon(History),
          tabBarAccessibilityLabel: 'History',
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
