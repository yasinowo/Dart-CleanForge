import '../../domain/entities/app_config_entity.dart';

class AppConfigModel {
  final bool isActive;
  final bool checkRoot;
  final bool enableNotif;
  final String signUpTutorialUrl;
  final String emergencyMessage;
  final String bannedApps;
  final String dateTime;
  final FeatureOptionsModel? featureOptions;
  final LocationOptionModel? locationOption;

  const AppConfigModel({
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

  factory AppConfigModel.fromJson({required Map<String, dynamic> innerData}) {
    final Map<String, dynamic>? featureOptionsData =
        innerData['featureOptions'] as Map<String, dynamic>?;
    final Map<String, dynamic>? locationOptionData =
        innerData['locationOption'] as Map<String, dynamic>?;

    return AppConfigModel(
      isActive: innerData['isActive'] as bool,
      checkRoot: innerData['checkRoot'] as bool,
      enableNotif: innerData['enableNotif'] as bool,
      signUpTutorialUrl: innerData['signUpTutorialUrl'] as String,
      emergencyMessage: innerData['emergencyMessage'] as String,
      bannedApps: innerData['bannedApps'] as String,
      dateTime: innerData['dateTime'] as String,
      featureOptions: featureOptionsData == null
          ? null
          : FeatureOptionsModel.fromJson(innerData: featureOptionsData),
      locationOption: locationOptionData == null
          ? null
          : LocationOptionModel.fromJson(innerData: locationOptionData),
    );
  }

  AppConfigEntity toEntity() {
    return AppConfigEntity(
      isActive: isActive,
      checkRoot: checkRoot,
      enableNotif: enableNotif,
      signUpTutorialUrl: signUpTutorialUrl,
      emergencyMessage: emergencyMessage,
      bannedApps: bannedApps,
      dateTime: dateTime,
      featureOptions: featureOptions?.toEntity(),
      locationOption: locationOption?.toEntity(),
    );
  }
}

class FeatureOptionsModel {
  final bool checkExpireDate;
  final int checkExpireDaysCnt;
  final bool requireShebaNumber;
  final bool showGlobalCargoSearch;
  final bool showJazbWaybillInquiry;

  const FeatureOptionsModel({
    required this.checkExpireDate,
    required this.checkExpireDaysCnt,
    required this.requireShebaNumber,
    required this.showGlobalCargoSearch,
    required this.showJazbWaybillInquiry,
  });

  factory FeatureOptionsModel.fromJson({required Map<String, dynamic> innerData}) {
    return FeatureOptionsModel(
      checkExpireDate: innerData['checkExpireDate'] as bool,
      checkExpireDaysCnt: (innerData['checkExpireDaysCnt'] as num).toInt(),
      requireShebaNumber: innerData['requireShebaNumber'] as bool,
      showGlobalCargoSearch: innerData['showGlobalCargoSearch'] as bool,
      showJazbWaybillInquiry: innerData['showJazbWaybillInquiry'] as bool,
    );
  }

  FeatureOptionsEntity toEntity() {
    return FeatureOptionsEntity(
      checkExpireDate: checkExpireDate,
      checkExpireDaysCnt: checkExpireDaysCnt,
      requireShebaNumber: requireShebaNumber,
      showGlobalCargoSearch: showGlobalCargoSearch,
      showJazbWaybillInquiry: showJazbWaybillInquiry,
    );
  }
}

class LocationOptionModel {
  final bool isActive;
  final int serviceType;
  final int accLevel;
  final int updateInterval;
  final int timeOut;
  final String notCheckDeviceId;

  const LocationOptionModel({
    required this.isActive,
    required this.serviceType,
    required this.accLevel,
    required this.updateInterval,
    required this.timeOut,
    required this.notCheckDeviceId,
  });

  factory LocationOptionModel.fromJson({required Map<String, dynamic> innerData}) {
    return LocationOptionModel(
      isActive: innerData['isActive'] as bool,
      serviceType: (innerData['serviceType'] as num).toInt(),
      accLevel: (innerData['accLevel'] as num).toInt(),
      updateInterval: (innerData['updateInterval'] as num).toInt(),
      timeOut: (innerData['timeOut'] as num).toInt(),
      notCheckDeviceId: innerData['notCheckDeviceId'] as String,
    );
  }

  LocationOptionEntity toEntity() {
    return LocationOptionEntity(
      isActive: isActive,
      serviceType: serviceType,
      accLevel: accLevel,
      updateInterval: updateInterval,
      timeOut: timeOut,
      notCheckDeviceId: notCheckDeviceId,
    );
  }
}
