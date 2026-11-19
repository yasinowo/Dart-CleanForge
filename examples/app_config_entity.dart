class AppConfigEntity {
  final bool isActive;
  final bool checkRoot;
  final bool enableNotif;
  final String signUpTutorialUrl;
  final String emergencyMessage;
  final String bannedApps;
  final String dateTime;
  final FeatureOptionsEntity? featureOptions;
  final LocationOptionEntity? locationOption;

  const AppConfigEntity({
    required this.isActive,
    required this.checkRoot,
    required this.enableNotif,
    required this.signUpTutorialUrl,
    required this.emergencyMessage,
    required this.bannedApps,
    required this.dateTime,
    this.featureOptions,
    this.locationOption,
  });
}

class FeatureOptionsEntity {
  final bool checkExpireDate;
  final int checkExpireDaysCnt;
  final bool requireShebaNumber;
  final bool showGlobalCargoSearch;
  final bool showJazbWaybillInquiry;

  const FeatureOptionsEntity({
    required this.checkExpireDate,
    required this.checkExpireDaysCnt,
    required this.requireShebaNumber,
    required this.showGlobalCargoSearch,
    required this.showJazbWaybillInquiry,
  });
}

class LocationOptionEntity {
  final bool isActive;
  final int serviceType;
  final int accLevel;
  final int updateInterval;
  final int timeOut;
  final String notCheckDeviceId;

  const LocationOptionEntity({
    required this.isActive,
    required this.serviceType,
    required this.accLevel,
    required this.updateInterval,
    required this.timeOut,
    required this.notCheckDeviceId,
  });
}
