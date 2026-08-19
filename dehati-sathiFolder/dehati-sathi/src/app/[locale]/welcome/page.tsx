'use client'
import React, { useState, useEffect, useTransition } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ArrowRight, Globe, Phone, Store as StoreIcon, Loader2, Search, Check, Milestone, Building2, Flag, LocateFixed, ArrowLeft, MapPin, Navigation, ChevronLeft, ChevronRight } from 'lucide-react'
import { useRouter, usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import axios from 'axios'
import { useDispatch } from 'react-redux'
import { updateLocation } from '@/redux/locationSlice'
import dynamic from 'next/dynamic'
import Image from 'next/image'

// Dynamic Map Import
const CheckoutMap = dynamic(() => import('@/components/CheckoutMap'), { 
    ssr: false,
    loading: () => (
        <div className="h-full w-full bg-gray-50 flex items-center justify-center text-gray-400 text-xs font-bold animate-pulse">
            Loading Map...
        </div>
    )
});

function WelcomePage() {
    const router = useRouter()
    const dispatch = useDispatch()
    const { data: session, update } = useSession()
    
    // Steps: 1=Intro, 2=Language, 3=Mobile, 4=Location
    const [step, setStep] = useState(1) 
    const [language, setLanguage] = useState<'en'|'hi'>('hi')
    const [mobile, setMobile] = useState('')
    const [mobileOtp, setMobileOtp] = useState('')
    const [mobileOtpSent, setMobileOtpSent] = useState(false)
    const [mobileOtpSessionToken, setMobileOtpSessionToken] = useState('')
    const [mobileOtpCooldown, setMobileOtpCooldown] = useState(0)
    const [mobileOtpError, setMobileOtpError] = useState('')
    const [devMobileOtp, setDevMobileOtp] = useState('')
    const [loading, setLoading] = useState(false)
    const [isPending, startTransition] = useTransition()
    const [isChangingLanguage, setIsChangingLanguage] = useState(false)
    const [referralInput, setReferralInput] = useState('')
    const pathname = usePathname()
    
    const [currentSlide, setCurrentSlide] = useState(0)
    
    // Auto-swipe carousel
    useEffect(() => {
        if (step === 1) {
            const timer = setInterval(() => {
                setCurrentSlide((prev) => (prev + 1) % 4)
            }, 4000)
            return () => clearInterval(timer)
        }
    }, [step])

    useEffect(() => {
        if (mobileOtpCooldown <= 0) return
        const timer = window.setTimeout(
            () => setMobileOtpCooldown((value) => value - 1),
            1000,
        )
        return () => window.clearTimeout(timer)
    }, [mobileOtpCooldown])


    useEffect(() => {
        window.dispatchEvent(new CustomEvent('dehati:onboarding-step', { detail: { step, language } }));
    }, [step, language]);

    // Apply pending referral code for Google signups
    useEffect(() => {
        const pendingCode = localStorage.getItem('pendingReferralCode');
        if (pendingCode && session?.user?.id) {
            axios.post('/api/user/referral', { referredByCode: pendingCode }).then(() => {
                localStorage.removeItem('pendingReferralCode');
            }).catch(() => {});
        }
    }, [session?.user?.id]);

    // --- LOCATION STATE ---
    const [mapPos, setMapPos] = useState<[number, number]>([20.5937, 78.9629]) 
    const [manualFields, setManualFields] = useState({ village: '', city: '', state: '', pincode: '' })
    const [fullAddress, setFullAddress] = useState("")
    const [resolvingLocation, setResolvingLocation] = useState(false)
    const [searchText, setSearchText] = useState("")

    // --- TRANSLATIONS (based on selected language) ---
    const isHindi = language === 'hi'
    const tr = {
        getStarted: isHindi ? 'शुरू करें' : 'Get Started',
        selectLanguage: isHindi ? 'भाषा चुनें' : 'Select Language',
        selectLanguageHint: isHindi ? 'Choose your preferred language' : 'पसंदीदा भाषा चुनें',
        continue: isHindi ? 'आगे बढ़ें' : 'Continue',
        mobileTitle: isHindi ? 'मोबाइल नंबर' : 'Mobile Number',
        mobileDesc: isHindi ? 'ऑर्डर डिलीवरी समन्वय के लिए हमें यह जानकारी चाहिए।' : 'We need this for order delivery coordination.',
        mobilePlaceholder: isHindi ? '10 अंक नंबर दर्ज करें' : 'Enter 10 digit number',
        referralPlaceholder: isHindi ? 'रेफरल कोड (वैकल्पिक)' : 'Referral Code (Optional)',
        verifyAndContinue: isHindi ? 'सत्यापित करें और जारी रखें' : 'Verify & Continue',
        sendOtp: isHindi ? 'व्हाट्सऐप OTP भेजें' : 'Send WhatsApp OTP',
        enterOtp: isHindi ? '6 अंकों का OTP दर्ज करें' : 'Enter 6 digit OTP',
        changeMobile: isHindi ? 'नंबर बदलें' : 'Change number',
        resendOtp: isHindi ? 'OTP फिर भेजें' : 'Resend OTP',
        pinLocation: isHindi ? 'स्थान तय करें' : 'Pin Location',
        searchVillage: isHindi ? 'गांव, शहर खोजें...' : 'Search village, city...',
        useCurrentLocation: isHindi ? 'वर्तमान स्थान उपयोग करें' : 'Use Current Location',
        autoDetect: isHindi ? 'GPS से स्वचालित पता लगाएं' : 'Auto-detect via GPS',
        detecting: isHindi ? 'खोज रहा है...' : 'Detecting...',
        addressDetails: isHindi ? 'पता विवरण' : 'Address Details',
        confirmDetails: isHindi ? 'नीचे दिए गए विवरण की पुष्टि करें' : 'Please confirm the details below',
        detectedAddress: isHindi ? 'पता मिला' : 'Detected Address',
        fetchingAddress: isHindi ? 'पता खोजा जा रहा है...' : 'Fetching address...',
        villageStreet: isHindi ? 'गांव / गली' : 'Village / Street',
        cityDistrict: isHindi ? 'शहर / जिला' : 'City / District',
        state: isHindi ? 'राज्य' : 'State',
        pincode: isHindi ? 'पिनकोड' : 'Pincode',
        confirmAndFinish: isHindi ? 'पुष्टि करें और समाप्त करें' : 'Confirm & Finish',
        connecting: isHindi ? 'जोड़ा जा रहा है...' : 'Connecting...',
        locationNotFound: isHindi ? 'स्थान नहीं मिला।' : 'Location not found.',
        pleaseSelectLocation: isHindi ? 'कृपया स्थान चुनें।' : 'Please select a location',
        locationDenied: isHindi ? 'स्थान अनुमति नहीं दी।' : 'Location access denied.',
        somethingWrong: isHindi ? 'कुछ गलत हो गया।' : 'Something went wrong.',
    }

    // --- NAVIGATION LOGIC ---

    const handleNext = () => setStep(prev => prev + 1)
    
    const errorFromResponse = (error: unknown, fallback: string) => {
        if (axios.isAxiosError(error)) {
            const message = error.response?.data?.message
            if (typeof message === 'string' && message.trim()) return message
        }
        return error instanceof Error ? error.message : fallback
    }

    const sendMobileOtp = async () => {
        if (mobile.length !== 10) return
        setLoading(true)
        setMobileOtpError('')
        try {
            const response = await axios.post('/api/auth/otp/send', {
                mobile,
                purpose: 'onboarding',
            })
            setMobileOtpSent(true)
            setMobileOtp('')
            setDevMobileOtp(response.data.devOtp || '')
            setMobileOtpCooldown(60)
        } catch (error: unknown) {
            setMobileOtpError(errorFromResponse(error, tr.somethingWrong))
        } finally {
            setLoading(false)
        }
    }

    const verifyMobileAndContinue = async () => {
        if (!/^\d{6}$/.test(mobileOtp)) return
        setLoading(true)
        setMobileOtpError('')
        try {
            const response = await axios.post('/api/auth/otp/verify', {
                mobile,
                otp: mobileOtp,
            })
            const token = response.data.otpSessionToken
            if (typeof token !== 'string') throw new Error('Mobile verification failed.')
            setMobileOtpSessionToken(token)
            if (referralInput.trim()) {
                axios.post('/api/user/referral', {
                    referredByCode: referralInput.trim().toUpperCase(),
                }).catch(() => {})
            }
            setStep(4)
        } catch (error: unknown) {
            setMobileOtpError(errorFromResponse(error, tr.somethingWrong))
        } finally {
            setLoading(false)
        }
    }

    const handleMobileNext = () => {
        if (mobileOtpSessionToken) {
            setStep(4)
            return
        }
        if (mobileOtpSent) {
            void verifyMobileAndContinue()
            return
        }
        void sendMobileOtp()
    }

    const resetMobileVerification = () => {
        setMobileOtpSent(false)
        setMobileOtp('')
        setMobileOtpSessionToken('')
        setMobileOtpError('')
        setDevMobileOtp('')
        setMobileOtpCooldown(0)
    }
    
    // 1. Forward Logic: Skip Mobile Step if it exists in session
    const handleLanguageNext = () => {
        if (session?.user?.mobile) {
            setMobile(session.user.mobile);
            setStep(4); // Jump to Location
        } else {
            setStep(3); // Go to Mobile Input
        }
    }

    const changeLanguage = (lang: 'en'|'hi') => {
        if(language === lang) return;
        setIsChangingLanguage(true);
        setLanguage(lang);
        const newPath = pathname.replace(/^\/(en|hi)/, `/${lang}`);
        startTransition(() => {
            router.replace(newPath);
            setIsChangingLanguage(false);
        });
    }

    // 2. Backward Logic: Smart Back Button
    const handleBack = () => {
        // If we are on Location (Step 4) AND user has a saved mobile number...
        // ...we skip Step 3 and go straight back to Welcome (Step 1)
        if (step === 4 && session?.user?.mobile) {
            setStep(1);
        } else if (step === 3) {
            setStep(1);
        } else {
            setStep(prev => prev - 1);
        }
    }

    // --- GEOCODING LOGIC ---
    const reverseGeocode = async (lat: number, lng: number) => {
        setResolvingLocation(true);
        try {
            const res = await axios.get(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`);
            const a = res.data.address;
            const newFields = {
                village: a.hamlet || a.village || a.road || a.neighbourhood || '',
                city: a.suburb || a.town || a.city || a.county || '',
                state: a.state || '',
                pincode: a.postcode || ''
            };
            setManualFields(newFields);
            updateFullAddress(newFields); 
            return res.data.display_name;
        } catch(e) { return "Unknown Location"; } 
        finally { setResolvingLocation(false); }
    }

    const forwardGeocode = async () => {
        if(!searchText) return;
        setResolvingLocation(true);
        try {
            const res = await axios.get(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchText)}&limit=1`);
            if (res.data && res.data[0]) {
                const lat = parseFloat(res.data[0].lat);
                const lon = parseFloat(res.data[0].lon);
                setMapPos([lat, lon]); 
                reverseGeocode(lat, lon);
            } else {
                alert(tr.locationNotFound);
            }
        } catch (e) { console.error(e); }
        finally { setResolvingLocation(false); }
    }

    const handleGPS = () => {
        if (!navigator.geolocation) return alert("GPS not supported");
        setResolvingLocation(true);
        navigator.geolocation.getCurrentPosition(
            async (pos) => {
                const { latitude, longitude } = pos.coords;
                setMapPos([latitude, longitude]);
                const addr = await reverseGeocode(latitude, longitude);
                setResolvingLocation(false);
            },
            () => { alert(tr.locationDenied); setResolvingLocation(false); },
            { enableHighAccuracy: true }
        );
    }

    const handleMapDrag = (pos: [number, number]) => {
        setMapPos(pos);
        reverseGeocode(pos[0], pos[1]);
    }

    // Auto-request location on Step 4
    useEffect(() => {
        if (step === 4 && !(session?.user as any)?.address) {
            handleGPS();
        }
    }, [step]);

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') forwardGeocode();
    }

    const handleInputChange = (field: keyof typeof manualFields, value: string) => {
        const updated = { ...manualFields, [field]: value };
        setManualFields(updated);
        updateFullAddress(updated);
    }

    const updateFullAddress = (fields: typeof manualFields) => {
        const parts = [fields.village, fields.city, fields.state, fields.pincode].filter(Boolean);
        setFullAddress(parts.join(", "));
    }

    const finishOnboarding = async () => {
        if(!fullAddress) return alert(tr.pleaseSelectLocation);
        setLoading(true)
        try {
            const res = await axios.post('/api/user/complete-profile', {
                language,
                mobile: mobile || session?.user?.mobile, 
                otpSessionToken: mobileOtpSessionToken || undefined,
                location: { lat: mapPos[0], lng: mapPos[1] },
                address: fullAddress
            })
            
            if(res.data.success) {
                dispatch(updateLocation({
                    lat: mapPos[0],
                    lng: mapPos[1],
                    address: fullAddress,
                    isManual: true
                }));
                localStorage.setItem("userLocation", JSON.stringify({
                    lat: mapPos[0], lng: mapPos[1], address: fullAddress
                }));
                await update({ isNewUser: false })
                router.refresh()
                router.push('/') 
            }
        } catch (error: unknown) {
            const code = axios.isAxiosError(error) ? error.response?.data?.code : undefined
            if (
                code === 'INVALID_MOBILE_VERIFICATION' ||
                code === 'MOBILE_VERIFICATION_REQUIRED'
            ) {
                resetMobileVerification()
                setStep(3)
            }
            alert(errorFromResponse(error, tr.somethingWrong))
        } finally {
            setLoading(false)
        }
    }

    const InputField = ({ icon: Icon, label, value, field }: any) => (
        <div className="relative border border-gray-200 rounded-xl px-3 py-2 bg-gray-50 focus-within:bg-white focus-within:ring-2 focus-within:ring-green-500 transition-all">
            <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-0.5">{label}</label>
            <div className="flex items-center gap-2">
                <Icon size={14} className="text-gray-400 shrink-0"/>
                <input 
                    type="text" 
                    value={value} 
                    onChange={(e) => handleInputChange(field, e.target.value)} 
                    className="w-full text-sm font-semibold text-gray-800 outline-none bg-transparent"
                    placeholder="..."
                />
            </div>
        </div>
    );

    return (
        <div className="h-screen w-full bg-white flex flex-col">
            <AnimatePresence mode="wait">
                
                {/* === STEP 1: WELCOME & LANGUAGE === */}
                {step === 1 && (
                    <motion.div 
                        key="step1"
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, x: -50 }}
                        className='flex-1 flex flex-col relative bg-cover bg-center bg-no-repeat'
                        style={{ backgroundImage: 'url("/welcome_bg.png")' }}
                    >
                        <div className="absolute inset-0 bg-white/75 md:bg-white/60 backdrop-blur-[2px]"></div>
                        {/* CAROUSEL SECTION */}
                        <div className="flex-1 relative overflow-hidden flex flex-col pt-4 pb-48 z-10">
                            <AnimatePresence mode="wait">
                                <motion.div 
                                    key={currentSlide}
                                    initial={{ opacity: 0, x: 50 }} 
                                    animate={{ opacity: 1, x: 0 }} 
                                    exit={{ opacity: 0, x: -50 }}
                                    transition={{ duration: 0.4 }}
                                    className="absolute inset-0 flex flex-col items-center justify-center p-6"
                                >
                                    <div className="w-full max-w-sm aspect-[4/3] relative rounded-3xl overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.1)] mb-8 bg-white border border-gray-100">
                                        <Image 
                                            src={currentSlide === 0 ? "/farmers_card.png" : currentSlide === 1 ? "/customers_card.png" : currentSlide === 2 ? "/students_card.png" : "/promoters_card.png"} 
                                            fill 
                                            className="object-cover" 
                                            alt="Feature" 
                                        />
                                    </div>
                                    <div className="text-center px-4">
                                        <h2 className="text-2xl font-black text-green-900 mb-3 drop-shadow-sm">
                                            {currentSlide === 0 ? (isHindi ? 'किसानों के लिए' : 'For Farmers') : 
                                             currentSlide === 1 ? (isHindi ? 'ग्राहकों के लिए' : 'For Customers') : 
                                             currentSlide === 2 ? (isHindi ? 'छात्रों के लिए (स्टडी ज़ोन)' : 'For Students (Study Zone)') : 
                                             (isHindi ? 'देहाती साथी प्रमोटर' : 'Dehati Sathi Promoters')}
                                        </h2>
                                        <p className="text-gray-800 font-bold leading-relaxed drop-shadow-sm bg-white/50 inline-block px-4 py-2 rounded-xl">
                                            {currentSlide === 0 ? (isHindi ? 'अब मंडी में सुबह जल्दी जाने की कोई चिंता नहीं। न ही कोई भारी कमीशन। सीधा खेत से बेचें।' : 'No need to panic early morning for Mandi. Say goodbye to high commissions. Sell directly from farm.') : 
                                             currentSlide === 1 ? (isHindi ? 'फार्म पिकअप और हब पिकअप की सुविधा। मंडी बाज़ार से भी कम दाम पर, खुदरा और थोक दोनों खरीदारी का आनंद लें।' : 'Farm & Hub pickup options. Enjoy retail & wholesale shopping at prices lower than Mandi Bhav.') : 
                                             currentSlide === 2 ? (isHindi ? 'अपनी पुरानी किताबें, नोट्स और स्टडी मटेरियल उचित दामों पर खरीदें और बेचें।' : 'Buy and resell your old books, notes, and study material at fair prices.') : 
                                             (isHindi ? 'अपने दोस्तों और परिवार को रेफर करें और बेहतरीन कमीशन कमाएं। देहाती साथी नेटवर्क से जुड़ें।' : 'Refer friends and family to earn amazing commissions. Join the Dehati Sathi network.')}
                                        </p>
                                    </div>
                                </motion.div>
                            </AnimatePresence>

                            {/* Indicators */}
                            <div className="absolute bottom-40 left-0 w-full flex justify-center gap-2 z-20">
                                {[0,1,2,3].map((i) => (
                                    <div key={i} className={`h-1.5 rounded-full transition-all duration-300 ${currentSlide === i ? 'w-6 bg-green-600' : 'w-2 bg-gray-300'}`} />
                                ))}
                            </div>
                        </div>

                        {/* BOTTOM ACTION AREA */}
                        <div className="absolute bottom-0 left-0 w-full bg-white rounded-t-3xl shadow-[0_-10px_40px_rgba(0,0,0,0.1)] p-6 z-20">
                            
                            {/* Next Button */}
                            <motion.button 
                                whileTap={{ scale: 0.98 }}
                                onClick={handleLanguageNext} 
                                className='w-full max-w-sm bg-[#0d6938] hover:bg-[#0a522c] text-white py-4 rounded-3xl font-bold shadow-lg transition-all flex items-center justify-center gap-2 text-lg mx-auto'
                            >
                                {isHindi ? 'आगे बढ़ें' : 'Next'} <ArrowRight size={20}/>
                            </motion.button>
                        </div>
                    </motion.div>
                )}

                {/* === STEP 3: MOBILE === */}
                {step === 3 && (
                    <motion.div 
                        key="step3"
                        initial={{ opacity: 0, x: 50 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -50 }}
                        className='flex-1 flex flex-col p-6 bg-white relative'
                    >
                        {/* Back Button handles smart navigation */}
                        <button onClick={handleBack} className="absolute top-6 left-6 p-2 bg-gray-100 rounded-full hover:bg-gray-200 transition-colors"><ArrowLeft size={24}/></button>

                        <div className="flex-1 flex flex-col items-center justify-center w-full max-w-md mx-auto text-center">
                            <Phone className='w-12 h-12 text-blue-600 mx-auto mb-4'/>
                            <h2 className='text-2xl font-bold text-gray-800 mb-2'>{tr.mobileTitle}</h2>
                            <p className='text-gray-500 mb-8'>{tr.mobileDesc}</p>
                            
                            <div className="relative mb-6 w-full max-w-xs">
                                <span className="absolute left-4 top-4 text-gray-400 font-bold text-lg">+91</span>
                                <input 
                                    type="tel" 
                                    placeholder={tr.mobilePlaceholder}
                                    className="w-full pl-14 pr-4 py-4 rounded-xl border-2 border-gray-200 text-lg font-bold text-gray-800 focus:border-green-500 focus:ring-4 focus:ring-green-50 outline-none transition-all placeholder:font-normal" 
                                    value={mobile} 
                                    disabled={mobileOtpSent}
                                    onChange={(e) => {
                                        setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                                        resetMobileVerification()
                                    }}
                                />
                            </div>

                            {mobileOtpSent && (
                                <div className="relative mb-4 w-full max-w-xs">
                                    <input
                                        inputMode="numeric"
                                        maxLength={6}
                                        placeholder={tr.enterOtp}
                                        className="w-full px-4 py-4 rounded-xl border-2 border-gray-200 text-center tracking-[0.35em] text-lg font-bold text-gray-800 focus:border-green-500 focus:ring-4 focus:ring-green-50 outline-none transition-all"
                                        value={mobileOtp}
                                        onChange={(e) => setMobileOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                        autoFocus
                                    />
                                    {devMobileOtp && <p className="mt-2 text-xs text-green-700">Dev OTP: {devMobileOtp}</p>}
                                </div>
                            )}

                            <div className="relative mb-8 w-full max-w-xs">
                                <input 
                                    type="text" 
                                    placeholder={tr.referralPlaceholder}
                                    className="w-full px-4 py-4 rounded-xl border-2 border-gray-200 font-bold text-gray-800 focus:border-green-500 focus:ring-4 focus:ring-green-50 outline-none transition-all placeholder:font-normal uppercase" 
                                    value={referralInput} 
                                    onChange={(e) => setReferralInput(e.target.value.toUpperCase())} 
                                    maxLength={6}
                                    disabled={mobileOtpSent}
                                />
                            </div>

                            {mobileOtpError && (
                                <p className="mb-4 w-full max-w-xs rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                                    {mobileOtpError}
                                </p>
                            )}

                            <motion.button 
                                whileTap={{ scale: 0.98 }}
                                onClick={handleMobileNext} 
                                disabled={
                                    loading ||
                                    mobile.length < 10 ||
                                    (mobileOtpSent && mobileOtp.length !== 6)
                                }
                                className='bg-green-600 hover:bg-green-700 disabled:bg-gray-300 disabled:text-gray-400 text-white px-10 py-3 rounded-full font-bold shadow-lg shadow-green-200 transition-all flex items-center gap-2'
                            >
                                {loading
                                    ? <Loader2 className="animate-spin" size={18}/>
                                    : mobileOtpSent
                                        ? tr.verifyAndContinue
                                        : tr.sendOtp}
                                {!loading && <ArrowRight size={18}/>}
                            </motion.button>

                            {mobileOtpSent && (
                                <div className="mt-5 flex items-center gap-5 text-sm font-semibold">
                                    <button type="button" onClick={resetMobileVerification} className="text-gray-600 hover:underline">
                                        {tr.changeMobile}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={mobileOtpCooldown > 0 || loading}
                                        onClick={() => void sendMobileOtp()}
                                        className="text-green-700 hover:underline disabled:text-gray-400 disabled:no-underline"
                                    >
                                        {mobileOtpCooldown > 0
                                            ? `${tr.resendOtp} (${mobileOtpCooldown}s)`
                                            : tr.resendOtp}
                                    </button>
                                </div>
                            )}
                        </div>
                    </motion.div>
                )}

                {/* === STEP 4: LOCATION === */}
                {step === 4 && (
                    <motion.div 
                        key="step4"
                        initial={{ opacity: 0, y: 50 }} animate={{ opacity: 1, y: 0 }}
                        className='flex flex-col h-full bg-white relative'
                    >
                        {/* Header */}
                        <div className="px-6 py-4 flex items-center justify-between border-b border-gray-100 bg-white sticky top-0 z-20">
                            {/* Back Button handles smart navigation */}
                            <button onClick={handleBack} className="p-2 hover:bg-gray-100 rounded-full text-gray-600 transition-colors">
                                <ArrowLeft size={24}/>
                            </button>
                            <h3 className="font-bold text-gray-800 text-lg">{tr.pinLocation}</h3>
                            <div className="w-8"></div>
                        </div>

                        {/* Scrollable Content */}
                        <div className="flex-1 overflow-y-auto px-6 pt-6 pb-32">
                            
                            {/* 1. Search Bar */}
                            <div className={`relative shadow-sm rounded-xl border border-gray-200 bg-white flex items-center overflow-hidden mb-6 transition-all focus-within:ring-2 focus-within:ring-green-500 focus-within:border-green-500`}>
                                <div className="pl-4 text-gray-400"><Search size={20} /></div>
                                <input 
                                    value={searchText}
                                    onChange={(e) => setSearchText(e.target.value)}
                                    onKeyDown={handleSearchKeyDown}
                                    type="text" 
                                    placeholder={tr.searchVillage} 
                                    className="flex-1 pl-3 pr-2 py-4 text-sm font-bold text-gray-800 outline-none bg-transparent placeholder:text-gray-400" 
                                />
                                <button 
                                    onClick={forwardGeocode} 
                                    className="px-6 py-4 bg-gray-900 hover:bg-black text-white font-bold text-xs tracking-wide transition-colors"
                                >
                                    {resolvingLocation ? <Loader2 size={16} className="animate-spin"/> : "SEARCH"}
                                </button>
                            </div>

                            {/* 1. GPS Quick Button */}
                            <button 
                                onClick={handleGPS} 
                                disabled={resolvingLocation}
                                className="relative w-full flex items-center gap-4 p-5 rounded-2xl bg-green-600 text-white border-2 border-green-400 shadow-[0_14px_35px_rgba(22,163,74,0.28)] hover:bg-green-700 transition-all mb-5 group"
                            >
                                <span className="absolute right-4 top-3 rounded-full bg-white text-green-700 px-2.5 py-1 text-[10px] font-black">सबसे आसान</span>
                                <div className="p-3 rounded-full bg-white text-green-700 group-hover:scale-110 transition-transform">
                                    {resolvingLocation ? <Loader2 size={22} className="animate-spin" /> : <Navigation size={22} fill="currentColor" />}
                                </div>
                                <div className="text-left">
                                    <h4 className="font-black text-base">{resolvingLocation ? (isHindi ? 'कृपया इंतज़ार करें...' : 'Please wait...') : tr.useCurrentLocation}</h4>
                                    <p className="text-xs text-green-50 mt-0.5">{resolvingLocation ? (isHindi ? 'लोकेशन ले रहे हैं...' : 'Fetching your location...') : tr.autoDetect}</p>
                                </div>
                                {resolvingLocation && <span className="ml-auto text-xs text-white font-semibold animate-pulse">{tr.detecting}</span>}
                            </button>

                            {/* 2. Map Container */}
                            <div className="relative h-[280px] w-full rounded-2xl border border-gray-300 overflow-hidden shadow-md mb-6 bg-gray-100">
                                <CheckoutMap position={mapPos} setPosition={handleMapDrag} />
                                
                                <button onClick={handleGPS} className="absolute bottom-4 right-4 z-[500] bg-white text-gray-700 p-3 rounded-full shadow-lg hover:bg-gray-50 border border-gray-200 transition-transform active:scale-95">
                                    <LocateFixed size={20} className="text-blue-600"/>
                                </button>
                            </div>

                            {/* 3. Form Fields */}
                            <div className="space-y-5">
                                <div className="mb-2">
                                    <h3 className="text-xl font-black text-gray-800">{tr.addressDetails}</h3>
                                    <p className="text-sm text-gray-500 font-medium">{tr.confirmDetails}</p>
                                </div>

                                <div className={`p-4 rounded-xl bg-blue-50 border border-blue-100 flex items-start gap-4`}>
                                    <Globe size={20} className="text-blue-600 mt-0.5 shrink-0"/>
                                    <div className="flex-1">
                                        <label className="text-[10px] font-bold text-blue-500 uppercase tracking-wider block mb-1">{tr.detectedAddress}</label>
                                        <textarea rows={2} value={fullAddress} onChange={e => setFullAddress(e.target.value)} className="w-full bg-transparent text-sm font-semibold text-blue-900 outline-none resize-none placeholder:text-blue-300" placeholder={tr.fetchingAddress}/>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <InputField icon={Milestone} label={tr.villageStreet} value={manualFields.village} field="village" onChange={(v: string) => setManualFields(p => ({...p, village: v}))} />
                                    <InputField icon={Building2} label={tr.cityDistrict} value={manualFields.city} field="city" onChange={(v: string) => setManualFields(p => ({...p, city: v}))} />
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <InputField icon={Flag} label={tr.state} value={manualFields.state} field="state" onChange={(v: string) => setManualFields(p => ({...p, state: v}))} />
                                    <InputField icon={MapPin} label={tr.pincode} value={manualFields.pincode} field="pincode" onChange={(v: string) => setManualFields(p => ({...p, pincode: v}))} />
                                </div>
                            </div>
                        </div>

                        {/* 4. Footer (Sticky) */}
                        <div className="absolute bottom-0 left-0 w-full p-6 bg-white border-t border-gray-100 z-20 shadow-[0_-10px_40px_rgba(0,0,0,0.05)]">
                            {/* MODERN SMALL BUTTON for Finish Step */}
                            <motion.button 
                                whileTap={{ scale: 0.98 }}
                                onClick={finishOnboarding} 
                                disabled={!fullAddress || loading} 
                                className='w-full py-3.5 rounded-full text-white font-bold text-lg shadow-lg shadow-green-200 hover:shadow-xl hover:-translate-y-0.5 transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-green-600 to-green-500 disabled:from-gray-300 disabled:to-gray-400 disabled:shadow-none disabled:cursor-not-allowed'
                            >
                                {loading ? <Loader2 className="animate-spin" size={20}/> : <Check size={20} strokeWidth={3} />}
                                {loading ? tr.connecting : tr.confirmAndFinish}
                            </motion.button>
                        </div>
                    </motion.div>
                )}

            </AnimatePresence>
        </div>
    )
}

export default WelcomePage
