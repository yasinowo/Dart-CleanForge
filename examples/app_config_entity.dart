class AppConfigEntity {
  final bool isActive;
  final bool checkRoot;
  final String emergencyMessage;
  final String signUpTutorialUrl;
  final bool isLocationActive;
  final int locationTimeOut;
  final String newVersionUrl;
  final bool enabledDirectDownload;

  const AppConfigEntity({
    required this.isActive,
    required this.checkRoot,
    required this.emergencyMessage,
    required this.signUpTutorialUrl,
    required this.isLocationActive,
    required this.locationTimeOut,
    required this.newVersionUrl,
    required this.enabledDirectDownload,
  });
}
