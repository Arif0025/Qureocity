const { AndroidConfig, withAndroidColors, withAndroidStyles } = require('expo/config-plugins');

const highlightName = 'qureocity_autofill_highlight';

module.exports = function withAutofillHighlight(config) {
  config = withAndroidColors(config, mod => {
    mod.modResults = AndroidConfig.Colors.setColorItem(
      AndroidConfig.Resources.buildResourceItem({ name: highlightName, value: '#20787878' }),
      mod.modResults
    );
    return mod;
  });

  return withAndroidStyles(config, mod => {
    mod.modResults = AndroidConfig.Styles.setStylesItem({
      xml: mod.modResults,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      item: AndroidConfig.Resources.buildResourceItem({
        name: 'android:autofilledHighlight',
        value: `@color/${highlightName}`,
        targetApi: 'o',
      }),
    });
    return mod;
  });
};
